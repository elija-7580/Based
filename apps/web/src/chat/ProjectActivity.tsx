// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedIconButton, BasedLinkRow, BasedSwitcher } from "@based/ui/astryx";
import type { AgentSnapshot } from "@based/brain";
import { useNow } from "../home/hooks.js";
import { Icon } from "../icons.js";
import { call } from "../shell/account.js";
import { isGuest } from "../shell/guest.js";
import type { History } from "../shell/router.js";
import { deviceNode, syncConfig } from "../shell/storage.js";
import { liveActivity } from "../team/board.js";
import type { ShellState } from "../worker/client.js";
import type { SyncConfig } from "../worker/protocol.js";
import { useShelfOpen } from "./ArtifactWorkspace.js";
import "./projectActivity.css";

type View = ReturnType<typeof liveActivity>[number]["id"];
type Selection = { server?: SyncConfig; device: string; project: string; key: string; pinned?: View; view: View; shown: boolean; failed?: boolean };

/** A device owns one local workspace. On a shared server a device alone does not identify a person.
 * Keep just the view id locally, never the login, token, project contents or a second queue. */
async function activityKey(device: string, project: string, server?: SyncConfig) {
  let identity: string[] = ["local"];
  if (server) {
    const response = await call(server.url, "/members/v1/me", { token: server.token });
    if (!response.ok) return;
    const { role, login } = await response.json() as { role?: unknown; login?: unknown };
    if (role !== "owner" && role !== "admin") return;
    if (role === "admin" && (typeof login !== "string" || !login.trim())) return;
    identity = [server.url.replace(/\/+$/, ""), role, typeof login === "string" ? login : ""];
  }
  const bytes = new TextEncoder().encode(JSON.stringify([device, project, ...identity]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "based.projectActivity." + [...digest].map(b => b.toString(16).padStart(2, "0")).join("");
}

const isView = (value: string | null): value is View => value === "needsYou" || value === "running" || value === "queued";

export function useProjectActivity(state: ShellState, project: string, enabled: boolean) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const device = deviceNode.get();
  const [picked, setPicked] = useState<Selection>();
  const allowed = enabled && state.ready && state.status.state !== "readonly" && !isGuest() && !syncConfig.unread() && !state.status.serverChange &&
    (server ? ["synced", "syncing"].includes(state.status.sync ?? state.status.state) : state.status.state === "local");
  useEffect(() => {
    if (!allowed || !device) { setPicked(undefined); return; }
    let generation = 0;
    const load = async () => {
      const current = ++generation;
      const key = await activityKey(device, project, server).catch(() => undefined);
      if (current !== generation) return;
      if (!key) { setPicked(undefined); return; }
      let pinned: View | undefined;
      try {
        const value = localStorage.getItem(key);
        if (isView(value)) pinned = value;
      } catch { /* The preview can still be opened. */ }
      setPicked(old => old?.key === key && old.server === server && old.pinned === pinned ? old
        : { key, device, server, project, pinned, view: pinned ?? "needsYou", shown: !!pinned });
    };
    void load();
    window.addEventListener("focus", load);
    return () => { ++generation; window.removeEventListener("focus", load); };
  }, [device, server, project, allowed]);
  // Reject the previous account/project synchronously, including the frame before the effect runs.
  const current = allowed && picked?.server === server && picked?.device === device && picked?.project === project ? picked : undefined;
  const change = (patch: Partial<Selection>) => { if (current) setPicked({ ...current, ...patch }); };
  const save = (view?: View) => {
    if (!current || deviceNode.get() !== device || server !== syncConfig.get() || isGuest()) return;
    try {
      if (view) localStorage.setItem(current.key, view);
      else localStorage.removeItem(current.key);
      change({ pinned: view, shown: !!view, failed: false });
    } catch { change({ failed: true }); }
  };
  return { current, unavailable: enabled && !current, toggle: () => change({ shown: !current?.shown }),
    choose: (value: string) => { if (isView(value)) change({ view: value }); }, save };
}

type Activity = ReturnType<typeof useProjectActivity>;

export function ActivityToggle({ activity }: { activity: Activity }) {
  const shelf = useShelfOpen();
  const { current, unavailable, toggle } = activity;
  if (shelf || (!current && !unavailable)) return null;
  return <BasedIconButton label={unavailable ? "Project activity requires a verified workspace" : current?.shown ? "Hide project activity" : "Show project activity"}
    disabled={!current} pressed={!!current?.shown} onClick={toggle} icon={<Icon name="auto" />} />;
}

export function ProjectActivity({ activity, snap, history }: { activity: Activity; snap: AgentSnapshot; history: History }) {
  const shelf = useShelfOpen();
  const current = activity.current;
  const project = current && snap.projects.find(p => p.id === current.project);
  if (!project || !current?.shown || shelf) return null;
  return <ActivityPanel key={current.key} current={current} activity={activity} snap={snap} history={history} name={project.name} />;
}

function ActivityPanel({ current, activity, snap, history, name }: {
  current: Selection; activity: Activity; snap: AgentSnapshot; history: History; name: string;
}) {
  const now = useNow(30_000);
  const groups = useMemo(() => liveActivity({ ...snap,
    runs: snap.runs.filter(r => r.data.projectID === current.project),
    tasks: snap.tasks.filter(t => t.data.projectID === current.project),
  }, now), [snap, current.project, now]);
  const group = groups.find(g => g.id === current.view)!;
  return <aside className="project-activity" aria-label="Project activity" data-testid="project-activity">
    <header>
      <h2 className="t-heading">Project activity</h2>
      <BasedIconButton label="Close project activity" onClick={activity.toggle} icon={<Icon name="close" />} />
    </header>
    <p className="t-desc">Runs and requests · {name}</p>
    <BasedSwitcher label="Activity" value={current.view} items={groups.map(({ id, label }) => ({ id, label }))} onChange={activity.choose} />
    <section className="project-activity-list" aria-label={group.label}>
      {group.items.map(item => "taskID" in item
        ? <BasedLinkRow key={"task:" + item.taskID} label={item.title} icon={<Icon name="tasks" />} meta={item.agent}
            onClick={() => history.navigate({ name: "tasks", request: item.taskID })} />
        : <BasedLinkRow key={"run:" + item.runID} label={item.title} icon={<Icon name="agent" />} meta={item.agent}
            onClick={() => history.navigate({ name: "agent", id: item.runID })} />)}
      {!group.items.length ? <p className="t-desc" role="status">{current.view === "needsYou" ? "Nothing needs you in this project." : "No matching activity in this project."}</p> : null}
    </section>
    {current.failed ? <p className="t-desc" role="alert">Could not save your view on this device.</p> : null}
    {current.pinned === current.view
      ? <BasedButton label="Unpin view" variant="ghost" onClick={() => activity.save()} />
      : <BasedButton label={current.pinned ? "Replace pinned view" : "Pin view on this device"} onClick={() => activity.save(current.view)} />}
  </aside>;
}
