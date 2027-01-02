// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Apps“ in der Library: alle eigenen Apps, dazu die fertigen zum Anfangen. Eine Zeile öffnet die App; was seltener
// gebraucht wird, steht im Menü der Zeile.
import type { AppPreset, AppsOverview } from "@based/brain/apps";
import type { AppInfo } from "@based/brain/apps/model";
import { BasedConfirm, BasedEmpty, BasedInlineName, BasedLinkRow, BasedMenu } from "@based/ui/astryx";
import { hiddenSidebarApps, showSidebarApp } from "../shell/storage.js";
import { useSyncExternalStore, useCallback, useEffect, useRef, useState } from "react";
import { LibraryTabs } from "../components/LibraryTabs.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { Icon } from "../icons.js";
import { EmptyDesk } from "../screens/Desk.js";
import { AreaActions, areaAction } from "../shell/AreaActions.js";
import { useAreaSidebarShown } from "../shell/areaSidebar.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { useListKeys } from "../shell/areaKeys.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { useScreenKeys } from "../shell/screenKeys.js";
import type { Navigate } from "../shell/router.js";
import { guarded } from "../shell/ViewBoundary.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { appIcon } from "./look.js";
import { PRESETS, changeApp, newID, openToBuild, reason } from "./parts.js";
import "./apps.css";

export const AppsScreen = guarded("Apps", Apps);
function Apps({ client, state, onNavigate }: { client: StoreClient; state: ShellState; onNavigate: Navigate }) {
  const hidden = useSyncExternalStore(hiddenSidebarApps.subscribe, hiddenSidebarApps.get);
  const readOnly = state.status.state === "readonly";
  const [data, setData] = useState<AppsOverview>();
  const { failed, setFailed, retry, attempt } = useRetry();
  const [renaming, setRenaming] = useState<string>();
  const [forget, setForget] = useState<AppInfo>();
  const sideShown = useAreaSidebarShown();
  const [tick, setTick] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.apps<AppsOverview>({ op: "list" }).then((d) => { if (live) { setData(d); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, state.ready, state.outline?.apps, attempt, tick, setFailed]);
  useListKeys(root, ".apps-rows .backlink");
  // Ohne Apps stehen die Vorlagen schon da: dann führt „New app“ zu ihnen statt zu einem Menü mit denselben Einträgen.
  const offered = !!data && !data.apps.length && !failed && !readOnly;
  const toStarters = () => root.current?.querySelector<HTMLElement>("[data-testid=apps-start] .backlink")?.focus();
  useScreenKeys(root, offered ? { [ACTION_KEYS.create]: toStarters } : undefined);
  useCreateIntent("app", () => { if (offered) toStarters(); else areaAction(root.current)?.click(); }, !!data && !readOnly);

  const create = async (preset: AppPreset) => {
    const id = newID();
    if (preset === "blank") openToBuild.add(id);
    if (await changeApp(client, { op: "create", id, preset }, "App created")) onNavigate({ name: "app", id });
  };
  const run = async (change: Parameters<typeof changeApp>[1], text?: string) => { await changeApp(client, change, text); reload(); };
  const starters = PRESETS.map((p) => ({ label: p.label, ...(p.description ? { description: p.description } : {}), onSelect: () => void create(p.id) }));
  const apps = data?.apps ?? [];

  return (
    <div className="content apps" ref={root} data-testid="apps" data-loaded={data ? "" : undefined}>
      <AreaActions main={readOnly || offered ? undefined : { label: "New app", items: starters }} />
      <div className="column">
        {sideShown ? null : <LibraryTabs value="apps" onNavigate={(to) => { if (to !== "apps") onNavigate({ name: to }); }} />}
        {failed ? <LoadProblem what="your apps" retry={retry} /> : null}
        {data && !apps.length && !failed ? <div className="apps-empty">
          <BasedEmpty figure={<EmptyDesk area="projects" />} headingLevel={2} title={readOnly ? "No apps yet" : "Start your first app"} />
          {readOnly ? null : <ul className="apps-rows" aria-label="Start with" data-testid="apps-start">
            {PRESETS.map((p) => <li key={p.id}><BasedLinkRow label={p.label} {...(p.description ? { snippet: p.description } : {})} icon={<Icon name={p.icon} size={16} />} onClick={() => void create(p.id)} /></li>)}
          </ul>}
        </div> : null}
        {apps.length ? <ul className="apps-rows" aria-label="Your apps" data-testid="apps-list">
          {apps.map((a, i) => (
            <li key={a.id} onContextMenu={event => {
              if (renaming === a.id) return;
              const trigger = event.currentTarget.querySelector<HTMLButtonElement>("button[aria-haspopup=menu]");
              if (!trigger) return;
              event.preventDefault();
              event.stopPropagation();
              trigger.focus();
              if (trigger.getAttribute("aria-expanded") !== "true") trigger.click();
            }}>
              {renaming === a.id ? <BasedInlineName label="App name" value={a.name} onClose={() => setRenaming(undefined)}
                onSave={async (name) => { await run({ op: "edit", id: a.id, edits: [{ do: "rename", name }] }); }} />
              : <BasedLinkRow label={a.name} icon={<Icon name={appIcon(a.icon)} size={16} />} onClick={() => onNavigate({ name: "app", id: a.id })}
                action={<BasedMenu label="Actions" ariaLabel={`Actions for ${a.name}`} icon={<Icon name="more" size={16} />} variant="ghost" align="end" items={[
                  { label: hidden.includes(a.id) ? "Show in sidebar" : "Remove from sidebar", onSelect: () => showSidebarApp(a.id, hidden.includes(a.id)) },
                  ...(readOnly ? [] : [
                  { label: "Rename", onSelect: () => setRenaming(a.id) },
                  { label: "Duplicate", onSelect: () => void run({ op: "duplicate", id: a.id, newID: newID() }, "App duplicated") },
                  ...(i > 0 ? [{ label: "Move up", onSelect: () => void run({ op: "move", id: a.id, before: apps[i - 1]!.id }) }] : []),
                  ...(i < apps.length - 1 ? [{ label: "Move down", onSelect: () => void run({ op: "move", id: a.id, ...(apps[i + 2] ? { before: apps[i + 2]!.id } : {}) }) }] : []),
                  {},
                  { label: "Delete", description: "Your databases stay", danger: true, onSelect: () => void run({ op: "remove", id: a.id }, "App deleted") },
                ])]} />} />}
            </li>
          ))}
        </ul> : null}
        {data?.deleted.length ? <section className="apps-section" aria-labelledby="apps-deleted">
          <h2 id="apps-deleted" className="t-section">Recently deleted</h2>
          <ul className="apps-rows" data-testid="apps-deleted">
            {data.deleted.map((a) => <li key={a.id}><BasedLinkRow label={a.name} icon={<Icon name={appIcon(a.icon)} size={16} />} {...(readOnly ? {} : { meta: "Restore" })}
              onClick={() => { if (!readOnly) void run({ op: "restore", id: a.id }, "App restored"); }}
              {...(readOnly ? {} : { action: <BasedMenu label="Actions" ariaLabel={`Actions for ${a.name}`} icon={<Icon name="more" size={16} />} variant="ghost" align="end" items={[
                { label: "Delete forever…", danger: true, onSelect: () => setForget(a) },
              ]} /> })} /></li>)}
          </ul>
        </section> : null}
      </div>
      <BasedConfirm open={!!forget} onClose={() => setForget(undefined)} title={`Delete “${forget?.name ?? ""}” forever?`} actionLabel="Delete forever"
        description="Its pages are gone for good. Your databases and everything in them stay."
        onConfirm={async () => { try { await client.apps({ op: "deleteForever", id: forget!.id }); } catch (e) { client.showNotice(reason(e)); } reload(); }} />
    </div>
  );
}
