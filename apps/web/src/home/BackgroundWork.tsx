// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { syncConfig } from "../shell/storage.js";
import type { SettingsSectionProps } from "../screens/settings/registry.js";
import "./backgroundWork.css";

interface Background {
  enabled: boolean;
  model?: string;
  github: { enabled: boolean; webhookEnabled: boolean; pullEnabled: boolean; repositories: {
    repo: string; projectID: string; count: number; lastDeliveryAt?: number;
  }[] };
}
type Config = NonNullable<ReturnType<typeof syncConfig.get>>;

/** Use only the server paired with this workspace. Another local instance may serve other data. */
export async function workspaceAPI<T>(target: Config, path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const current = syncConfig.get();
  if (!current || target.url !== current.url || target.token !== current.token) throw new Error("The connected workspace changed. Reopen this view.");
  const r = await fetch(target.url.replace(/\/+$/, "") + path, {
    method: body ? "POST" : "GET", redirect: "error", cache: "no-store",
    headers: { Authorization: "Bearer " + target.token, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: signal ?? AbortSignal.timeout(30_000),
  });
  const result = await r.json().catch(() => undefined);
  if (!r.ok || !result) throw new Error(r.status === 401 ? "Reconnect this device to the server." : r.status === 404 ? "This server does not offer that feature. Check its version and settings." : "The server could not complete this request. Check the connection and permissions.");
  return result as T;
}

export function useBackgroundWork() {
  const target = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [value, setValue] = useState<{ target: Config; data?: Background; error?: string }>();
  const [tick, refresh] = useState(0);
  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    let live = true;
    workspaceAPI<Background>(target, "/agents/v1/background", undefined, controller.signal).then((data) => {
      if (live && data.github && Array.isArray(data.github.repositories)) setValue({ target, data });
      else if (live) setValue({ target, error: "Check the server version." });
    }, () => { if (live) setValue({ target, error: "Server unavailable. Check your connection and server version." }); })
      .finally(() => clearTimeout(timer));
    return () => { live = false; controller.abort(); clearTimeout(timer); };
  }, [target, tick]);
  const matched = value?.target === target ? value : undefined;
  return { target, ...matched, reload: () => refresh((v) => v + 1) };
}

export function BackgroundWork({ state, navigate }: SettingsSectionProps) {
  const { target, data, error, reload } = useBackgroundWork();
  const [message, setMessage] = useState("");
  const [syncing, setSyncing] = useState("");
  const pull = async (repo: string) => {
    if (!target || syncing) return;
    setSyncing(repo);
    setMessage("");
    try {
      const response = await workspaceAPI<{ imported: number; truncated: boolean }>(target, "/github/v1/sync", { repo });
      setMessage(repo + " · " + response.imported + " issues imported." + (response.truncated ? " Only the latest 500 were checked." : ""));
      reload();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Sync failed."); }
    finally { setSyncing(""); }
  };
  return <section className="background-work">
    <div className="work-head">
      <strong>{!target ? "Work on this device" : !data ? error ?? "Checking server…" : data.enabled ? "Server ready" : "Device only"}</strong>
      <BasedButton label={target ? "Refresh" : "Connect server"} onClick={() => target ? reload() : navigate({ name: "settings", page: "sync" })} />
    </div>
    <p className="t-desc">{data?.enabled
      ? "New requests in enabled projects can continue on the server while the app is closed. It must stay awake and online. Model: " + (data.model ?? "Server default")
      : data ? "Set BASED_PROJECT_MODEL to provider/model on the server. Configure the matching provider and restart the server." : target ? "" : "Connect a server to keep projects running when you close Based."}</p>
    <div className="work-head">
      <BasedButton label="Projects" onClick={() => navigate({ name: "team", tab: "projects" })} />
      {target ? <BasedButton label="Sync & server" variant="ghost" onClick={() => navigate({ name: "settings", page: "sync" })} /> : null}
    </div>
    <strong>GitHub issues</strong>
    {data?.github.repositories.length ? <>
      <p className="t-desc">{data.github.webhookEnabled ? "Webhook configured." : "Webhook off."} New issues wait for your decision before planning.</p>
      {data.github.repositories.map((r) => <div className="work-head" key={r.repo}>
        <div><strong>{r.repo}</strong><p className="t-desc">{state.agents?.projects.find((p) => p.id === r.projectID)?.name ?? r.projectID} · {r.count} issues
          {r.lastDeliveryAt ? " · " + new Date(r.lastDeliveryAt).toLocaleString() : ""}</p></div>
        {data.github.pullEnabled ? <BasedButton label="Sync issues" busy={syncing === r.repo} disabled={!!syncing} onClick={() => void pull(r.repo)} /> : null}
      </div>)}
    </> : <p className="t-desc">No repositories linked. Map a repository to a project on your Based server to receive issues.</p>}
    {message ? <p role="status" className="t-desc">{message}</p> : null}
  </section>;
}
