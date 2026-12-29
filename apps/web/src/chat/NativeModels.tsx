// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Modelle und Konten in der iPhone-App: oben, womit der Chat antwortet, darunter je Anbieter eine Zeile mit ihrem Stand.
// Was es zu einem Konto zu tun gibt, steht in seinem Blatt. Gezeichnet wird das von iOS (mobile/nativeMirror.ts).
import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedDialog, BasedPicker } from "@based/ui/astryx";
import type { PermissionMode } from "@based/brain";
import { Programs } from "../coding/Programs.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { Icon } from "../icons.js";
import { Group, LinkRows, Row } from "../screens/settings/parts.js";
import { ChatGPTPanel, ClaudePlanPanel, PERMISSIONS } from "./AiSettingsSection.js";
import { currentChoice, modelChoices } from "./modelChoices.js";
import { ModelPicker, ThinkingPicker } from "./ModelPicker.js";
import { ProviderEditor } from "./ProviderEditor.js";
import type { AiConfig, ProviderKind } from "./aiConfig.js";

const ACCOUNTS: { kind: ProviderKind; name: string; hint: string }[] = [
  { kind: "claude", name: "Claude", hint: "Subscription" },
  { kind: "chatgpt", name: "ChatGPT", hint: "Subscription" },
  { kind: "openrouter", name: "OpenRouter", hint: "Many models, one account" },
  { kind: "anthropic", name: "Anthropic", hint: "API key" },
  { kind: "openai", name: "OpenAI", hint: "API key" },
  { kind: "ollama", name: "Ollama", hint: "Your own models" },
  { kind: "compatible", name: "Another server", hint: "OpenAI-compatible" },
];

export function NativeModels({ config, initialKind }: { config: AiConfig; initialKind?: ProviderKind | undefined }) {
  const state = useSyncExternalStore(config.subscribe, config.getState);
  const [open, setOpen] = useState<ProviderKind | undefined>(initialKind);
  useEffect(() => { if (!state.loaded) void config.load(); }, [config, state.loaded]);
  const choices = modelChoices(config), value = currentChoice(config, choices), selected = choices.find((x) => x.id === value);
  // Womit der Chat gerade antwortet; beim Weg je Aufgabe ist es keines allein.
  const active = selected?.level ? undefined : config.activeModel();
  const chosen = value === "server" ? undefined : active;
  const usable = !!active || config.models().some((m) => m.usable);
  const connected = (kind: ProviderKind) => config.providers().some((p) => p.id === kind && p.ready) || config.models().some((m) => m.kind === kind && m.usable);
  const account = ACCOUNTS.find((x) => x.kind === open), permission = PERMISSIONS.find((x) => x.mode === state.settings.permission);
  const rows = (ready: boolean) => ACCOUNTS.filter((x) => connected(x.kind) === ready).map((x) => ({
    id: "account-" + x.kind, label: x.name, hint: x.hint, onOpen: () => setOpen(x.kind),
    sign: <ModelLogo model={x.kind} fallback={<Icon name="model" size={16} />} />, ...(ready ? { value: active?.kind === x.kind ? "In use" : "Connected" } : {}),
  }));
  const ready = rows(true), others = rows(false);
  const close = () => setOpen(undefined);
  return (
    <section className="ai-settings-page" aria-label="AI models" data-testid="ai-settings">
      <Group>
        {usable ? <Row label="Model"><ModelPicker label="Model" testID="ai-active-model" config={config} short="name" /></Row> : null}
        {chosen && config.thinking(chosen) ? <Row label="Thinking"><ThinkingPicker plain config={config} chosen={chosen} testID="ai-thinking" onChange={(effort) => config.setModel(config.withThinking(chosen.ref, effort), chosen.account)} /></Row> : null}
        <Row label="Permission" hint={permission?.desc}>
          <BasedPicker label="Permission" brief value={state.settings.permission} onChange={(v) => config.setPermission(v as PermissionMode)}
            options={PERMISSIONS.map((x) => ({ id: x.mode, label: x.name, description: x.desc }))} />
        </Row>
        <Programs config={config} />
      </Group>
      {ready.length ? <><h3 className="settings-subhead">Accounts</h3><LinkRows label="Accounts" links={ready} /></> : null}
      <h3 className="settings-subhead">{ready.length ? "Add an account" : "Connect a model"}</h3>
      {ready.length ? null : <p className="t-desc">Use a subscription you already pay for. No API key needed.</p>}
      <LinkRows label="Add an account" links={others} />
      {account ? <BasedDialog open title={account.name} onClose={close} testID="ai-account">
        {account.kind === "claude" ? <ClaudePlanPanel sheet config={config} on={state.settings.providers.claude.models.length > 0} onUse={close} />
          : account.kind === "chatgpt" ? <ChatGPTPanel sheet config={config} on={state.settings.providers.chatgpt.models.length > 0} onUse={close} />
          : <ProviderEditor config={config} kind={account.kind} onDone={close} removable />}
      </BasedDialog> : null}
    </section>
  );
}
