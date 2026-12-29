// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Schritt „models“: Abos anmelden und Schlüssel eintragen, mit denselben Formularen wie Settings → Models. Das erste
// verbundene Modell schaltet AI ein (shell/ai.ts); wer nichts verbindet, behält Based ohne AI.
import { BasedButton, BasedPicker } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { aiConfig, PROVIDERS, providerInfo, type ProviderKind } from "../../chat/aiConfig.js";
import { ChatGPTPanel, ClaudePlanPanel } from "../../chat/AiSettingsSection.js";
import { ownClaudeSignIn } from "../../chat/ClaudeLogin.js";
import { ProviderEditor } from "../../chat/ProviderEditor.js";
import { ModelLogo } from "../../connections/ConnectionIcon.js";
import { Icon } from "../../icons.js";
import { aiSetting } from "../../shell/ai.js";
import type { SetupProps } from "../AiSetup.js";
import { Connected, SetupFrame, SetupRow } from "./SetupFrame.js";
import { useMacServer } from "./useMacServer.js";
import "../../connections/connections.css";

const MAIN: readonly { kind: ProviderKind; title: string; text: string; action: string }[] = [
  // Based Notes bietet keine Claude-Anmeldung an (ClaudeLogin.tsx): dort nur der Weg über das eigene Claude Code.
  ownClaudeSignIn(undefined) ? { kind: "claude", title: "Claude", text: "Through the Claude Code you signed in to yourself.", action: "Set up" }
    : { kind: "claude", title: "Claude", text: "With your Claude subscription.", action: "Sign in" },
  { kind: "chatgpt", title: "ChatGPT", text: "With your ChatGPT subscription.", action: "Sign in" },
  { kind: "mistral", title: "Mistral", text: "With an API key. You pay Mistral per use.", action: "Add key" },
  { kind: "deepseek", title: "DeepSeek", text: "With an API key. It stores data in China, so keep private pages away from it.", action: "Add key" },
];
const OTHER = PROVIDERS.filter((p) => !MAIN.some((m) => m.kind === p.kind));

const logo = (kind: ProviderKind) => <ModelLogo model={kind} size={20} fallback={<Icon name="model" size={20} />} />;

export function ModelsStep({ client, steps, next, back, skip }: SetupProps) {
  const config = aiConfig();
  const state = useSyncExternalStore(config.subscribe, config.getState);
  const [open, setOpen] = useState<ProviderKind>();
  /**
   * Hier geöffnete Anbieter und ob sie da schon verbunden waren. AI geht erst an, wenn einer davon neu verbunden oder sein
   * Formular gesichert ist, nicht schon wegen eines alten Schlüssels oder eines Formulars, das man nur ansah (Astra, E14-010).
   */
  const opened = useRef(new Map<ProviderKind, boolean>());
  useEffect(() => { if (!state.loaded) void config.load(); }, [config, state.loaded]);
  useEffect(() => { void config.refreshProviders(); }, [config]);
  const connected = (kind: ProviderKind) => config.models().some((m) => m.kind === kind && m.usable);
  const any = config.models().some((m) => m.usable);
  const fresh = [...opened.current].some(([kind, before]) => !before && connected(kind));
  useEffect(() => { if (fresh) aiSetting.set(true); }, [fresh]);

  const toggle = (kind: ProviderKind | undefined) => { setOpen(kind === open ? undefined : kind); if (kind && !opened.current.has(kind)) opened.current.set(kind, connected(kind)); };
  const here = useMacServer(client);
  const form = (kind: ProviderKind) => providerInfo(kind).viaServer && here.offered && !config.codingClient() ? <>
    <p className="t-desc">Based uses the {kind === "claude" ? "Claude Code" : "Codex"} login on this Mac. A small server on this Mac connects the two, nobody else can reach it.</p>
    <span className="tour-actions"><BasedButton label="Start on this Mac" variant="secondary" busy={here.busy} onClick={() => void here.start()} /></span>
    {here.error ? <p className="chat-error t-desc" role="alert">{here.error}</p> : null}
  </> : kind === "claude" ? <ClaudePlanPanel config={config} on={state.settings.providers.claude.models.length > 0} />
    : kind === "chatgpt" ? <ChatGPTPanel config={config} on={state.settings.providers.chatgpt.models.length > 0} />
    : <ProviderEditor key={kind} config={config} kind={kind} onDone={() => { opened.current.set(kind, false); setOpen(undefined); }} onCancel={() => setOpen(undefined)} />;
  const row = (kind: ProviderKind, title: string, text: string, action: string) => {
    const on = connected(kind), shown = open === kind;
    return <SetupRow key={kind} testID={`setup-model-${kind}`} mark={logo(kind)} title={title} text={text}
      aside={<>{on ? <Connected /> : null}{shown || !on ? <BasedButton label={shown ? "Close" : action} ariaLabel={shown ? `Close ${title}` : `${action} for ${title}`} variant={shown ? "ghost" : "secondary"} onClick={() => toggle(kind)} />
        : <BasedButton label="Change" ariaLabel={`Change ${title}`} variant="ghost" onClick={() => toggle(kind)} />}</>}>
      {shown ? form(kind) : null}
    </SetupRow>;
  };
  const extra = OTHER.filter((p) => connected(p.kind) || open === p.kind);

  return (
    <SetupFrame step="models" steps={steps} title="Bring your own brains" lead="Sign in with what you already pay for. One is enough, more can follow."
      back={back} leave={{ label: "Skip", onClick: skip }} next={{ label: "Continue", onClick: next }} forward={next}>
      <ul className="tour-points">
        {MAIN.map((m) => row(m.kind, m.title, m.text, m.action))}
        {extra.map((p) => row(p.kind, p.name, providerInfo(p.kind).hint, "Connect"))}
        {extra.length < OTHER.length ? (
          <SetupRow testID="setup-model-other" mark={<Icon name="plus" size={20} />} title="Something else" text="Gemini, OpenRouter, an API key from OpenAI or Anthropic, or a model on this computer."
            aside={<BasedPicker label="Provider" emptyLabel="Choose" defaultValue="" value="" onChange={(v) => toggle(v as ProviderKind)}
              options={OTHER.filter((p) => !extra.includes(p)).map((p) => ({ id: p.kind, label: p.name, icon: <ModelLogo model={p.kind} fallback={<Icon name="model" size={16} />} /> }))} />} />
        ) : null}
      </ul>
      <p className="t-desc welcome-foot">{any ? "What you or an agent sends to a model goes to its provider." : "Without a model Based stays what it is: your notes, without AI. What you send to a model goes to its provider."}</p>
    </SetupFrame>
  );
}
