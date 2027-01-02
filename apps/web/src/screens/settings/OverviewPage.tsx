// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Overview (Elijá, 25.12.2026: „bitte die Einstellungen krass überarbeiten“). Die erste Seite: was etwas
// braucht, die vier Dinge, die man wirklich umstellt, und der Stand des Arbeitsbereichs mit einem Weg dorthin. Hier wird
// nichts Eigenes gespeichert: jede Bedienung ist dieselbe wie auf der Seite, zu der sie gehört.
import { BasedPicker } from "@based/ui/astryx";
import { useEffect, useSyncExternalStore } from "react";
import { PERMISSIONS } from "../../chat/AiSettingsSection.js";
import { aiConfig } from "../../chat/aiConfig.js";
import { ModelPicker } from "../../chat/ModelPicker.js";
import { registerBuiltinConnections } from "../../connections/builtin.js";
import { grouped, mergeAccounts, summary } from "../../connections/model.js";
import { connectionSources } from "../../connections/sources.js";
import { aiSetting } from "../../shell/ai.js";
import { settingsPageVisible } from "../../shell/beta.js";
import { isGuest } from "../../shell/guest.js";
import { startPage, syncConfig } from "../../shell/storage.js";
import { serverRestarting, syncLabel, syncText } from "../../shell/syncText.js";
import { TODAY_NAME } from "../../shell/names.js";
import type { PermissionMode } from "@based/brain";
import { Group, Groups, LinkRows, Row, type SettingsLink } from "./parts.js";
import type { SettingsSectionProps } from "./registry.js";
import { ThemeChoice } from "./ThemeChoice.js";

const PROBLEM: ReadonlySet<string> = new Set(["error", "offline", "memory"]);

/** Verbindungen, wie die Seite „Connections“ sie zählt; ohne den Bereich (Beta, Gast) keine. */
function useConnections(client: SettingsSectionProps["client"], ai: boolean) {
  const on = settingsPageVisible("connections") && !isGuest();
  if (on) registerBuiltinConnections(client);
  useSyncExternalStore(connectionSources.subscribe, connectionSources.getVersion);
  useEffect(() => { if (on) connectionSources.refresh(); }, [on]);
  return on ? grouped(mergeAccounts(connectionSources.items()), { ai }).flatMap((g) => g.items) : undefined;
}

export function OverviewPage({ client, state, appearance, setAppearance, navigate }: SettingsSectionProps) {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get) && settingsPageVisible("agents");
  const config = aiConfig();
  const models = useSyncExternalStore(config.subscribe, config.getState);
  useEffect(() => { if (ai && !models.loaded) void config.load(); }, [ai, config, models.loaded]);
  const usable = config.models().some((m) => m.usable);
  const connections = useConnections(client, ai);
  const home = useSyncExternalStore(startPage.subscribe, ai ? startPage.withAgents : startPage.get);
  const open = (page: string) => () => navigate({ name: "settings", page });

  const status = state.status;
  const broken = connections?.filter((c) => c.state === "reconnect") ?? [];
  const needs: SettingsLink[] = [
    ...(PROBLEM.has(status.state) && !serverRestarting(status) && !isGuest() ? [{ id: "needs-sync", icon: "sync" as const, label: syncLabel(status), hint: syncText(status), onOpen: open("sync") }] : []),
    ...(ai && models.loaded && !usable ? [{ id: "needs-model", icon: "model" as const, label: "Choose a model", hint: "Connect a subscription, a key or Ollama.", onOpen: open("agents") }] : []),
    ...(broken.length ? [{ id: "needs-connections", icon: "link" as const, label: broken.length === 1 ? `Reconnect ${broken[0]!.name}` : `Reconnect ${broken.length} connections`,
      hint: broken.length === 1 ? broken[0]!.stateText : broken.map((c) => c.name).join(", "), onOpen: open("connections") }] : []),
  ];
  const name = [state.outline?.workspaceIcon, state.outline?.workspaceName || "Workspace"].filter(Boolean).join(" ");
  const synced = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const places: SettingsLink[] = [
    { id: "overview-workspace", icon: "buildings", label: "Workspace", value: name, onOpen: open("workspace") },
    { id: "overview-sync", icon: "sync", label: "Sync & server", value: isGuest() ? "Shared link" : syncLabel(status), onOpen: open("sync") },
    ...(synced && !isGuest() ? [{ id: "overview-device", icon: "phone" as const, label: "Add a device", value: "Scan a code", onOpen: open("pair") }] : []),
    ...(connections ? [{ id: "overview-connections", icon: "link" as const, label: "Connections", value: summary(connections, connectionSources.problem() !== undefined), onOpen: open("connections") }] : []),
    { id: "overview-home", icon: "home", label: "Home", value: (home && state.titles.get(home)) || (ai ? TODAY_NAME : "First page"), onOpen: open("editor") },
  ];
  return (
    <Groups>
      {needs.length ? <section className="settings-needs" aria-label="Needs you" data-testid="settings-needs">
        <LinkRows label="Needs you" links={needs} />
      </section> : null}
      <Group>
        <Row label="Theme"><ThemeChoice value={appearance.theme} onChange={(theme) => setAppearance({ ...appearance, theme })} /></Row>
        {ai && usable ? <Row label="Chat model" hint="All chats on this device.">
          <ModelPicker label="Chat model" testID="overview-model" config={config} short="name" />
        </Row> : null}
        {ai ? <Row label="What Based may do alone" hint={PERMISSIONS.find((p) => p.mode === models.settings.permission)?.desc}>
          <BasedPicker label="What Based may do alone" brief value={models.settings.permission} testID="overview-permission"
            options={PERMISSIONS.map((p) => ({ id: p.mode, label: p.name, description: p.desc }))} onChange={(v) => config.setPermission(v as PermissionMode)} />
        </Row> : null}
      </Group>
      <LinkRows label="This workspace" links={places} />
    </Groups>
  );
}
