// BSD-159: Einstellungen für die KI (BYOK) – Anbieter, Schlüssel, Modelle, Freigaben. Als eigene Sektion, damit
// Settings.tsx sie mit einer Zeile einbinden kann (`<AiSettingsSection />`); der Chat zeigt sie auch selbst.
// Schlüssel liegen in der verschlüsselten Ablage. Nur „Load models“ fragt die Liste beim API-Anbieter ab.
import { guarded } from "../shell/ViewBoundary.js";
import { copyText } from "../shell/copyText.js";
import { routeToHash } from "../shell/router.js";
import { isChatPanelOpen, toggleChatPanel } from "./panel.js";
import { ChatGPTLogin } from "./ChatGPTLogin.js";
import { ClaudeLogin, ownClaudeSignIn } from "./ClaudeLogin.js";
import { ModelPicker } from "./ModelPicker.js";
import { NativeModels } from "./NativeModels.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { ProviderEditor } from "./ProviderEditor.js";
import { ProgramVersions } from "../coding/ProgramVersions.js";
import { Programs } from "../coding/Programs.js";
import { codingErrorMessage, type ChatGPTStatus, type ClaudePlanStatus, type PermissionMode } from "@based/brain";
import { useEffect, useState, useSyncExternalStore } from "react";
import { aiConfig, PROVIDERS, type AiConfig, type ProviderKind } from "./aiConfig.js";
import "./chat.css";
import { Group, Row, Value } from "../screens/settings/parts.js";
import { Icon } from "../icons.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { appShellPort } from "../desktop.js";
import { BasedButton, BasedPicker } from "@based/ui/astryx";

export const PERMISSIONS: { mode: PermissionMode; name: string; short: string; desc: string }[] = [
  { mode: "ask", name: "Ask every time", short: "Ask always", desc: "Confirm each action, also searching and reading" },
  { mode: "askEdits", name: "Ask before edits", short: "Ask first", desc: "Reads freely, asks before writing" },
  { mode: "free", name: "Work freely", short: "Freely", desc: "Edits without asking — every change is one undo step" },
  { mode: "plan", name: "Plan first", short: "Plan", desc: "Reads freely and proposes a plan; changes run only after you run the plan" },
];

export type QuickProvider = "chatgpt" | "claude" | "openrouter" | "ollama";

export function QuickModelSetup({ onChoose }: { onChoose: (kind: QuickProvider) => void }) {
  return <div className="ai-actions" role="group" aria-label="Quick setup">
    <BasedButton label="ChatGPT" icon={<ModelLogo model="chatgpt" />} onClick={() => onChoose("chatgpt")} />
    <BasedButton label="Claude subscription" icon={<ModelLogo model="claude" />} onClick={() => onChoose("claude")} />
    <BasedButton label="OpenRouter" icon={<ModelLogo model="openrouter" />} onClick={() => onChoose("openrouter")} />
    <BasedButton label="Ollama" icon={<ModelLogo model="ollama" />} onClick={() => onChoose("ollama")} />
  </div>;
}

export function AiSettingsSection(props: { config?: AiConfig; compact?: boolean; initialKind?: ProviderKind }) {
  return nativeScreens() ? <NativeModels config={props.config ?? aiConfig()} initialKind={props.initialKind} /> : <WebModels {...props} />;
}

function WebModels({ config = aiConfig(), compact = false, initialKind }: { config?: AiConfig; compact?: boolean; initialKind?: ProviderKind }) {
  const state = useSyncExternalStore(config.subscribe, config.getState);
  const [kind, setKind] = useState<ProviderKind | undefined>(initialKind);
  const active = config.activeModel();
  const selected = kind ?? active?.kind;
  const connected = (id: Plan) => config.providers().some(p => p.id === id && p.ready);
  useEffect(() => { if (!state.loaded) void config.load(); }, [config, state.loaded]);
  const permissions = PERMISSIONS.map((x) => ({ id: x.mode, label: x.name }));
  const permission = PERMISSIONS.find((x) => x.mode === state.settings.permission)?.desc;
  const usable = active || config.models().some((m) => m.usable);
  const picker = <BasedPicker label={selected ? "Provider" : "API keys and other providers"} value={selected ?? ""} onChange={(v) => setKind(v as ProviderKind)} testID="ai-provider"
    options={PROVIDERS.map((x) => ({ id: x.kind, label: x.kind === "claude" ? "Claude subscription" : x.name,
      icon: <ModelLogo model={x.kind} fallback={<Icon name="model" size={16} />} />, ...(x.needsKey ? { description: "API key" } : {}) }))} />;
  const provider = selected === "claude" || selected === "chatgpt" ? <>
    {config.codingClient() && <p className="t-desc">{config.executionLocation()}{connected(selected) && " · Connected"}</p>}
    {selected === "claude" ? <ClaudePlanPanel config={config} on={state.settings.providers.claude.models.length > 0} /> :
      <ChatGPTPanel config={config} on={state.settings.providers.chatgpt.models.length > 0} />}
  </> : selected ? <ProviderEditor key={selected} config={config} kind={selected} /> : null;
  // In den Einstellungen dieselben Zeilen wie überall dort; im Chat (schmal) untereinander mit eigener Überschrift.
  if (!compact) return (
    <section className="ai-settings-page" aria-label="AI models" data-testid="ai-settings">
      <Group>
        {usable ? <Row label="Chat model" hint="All chats on this device. Agents keep their own model.">
          <ModelPicker label="Chat model" testID="ai-active-model" config={config} />
        </Row> : null}
        <Row label="What Based may do alone" hint={permission}>
          <BasedPicker label="What Based may do alone" brief value={state.settings.permission} onChange={(v) => config.setPermission(v as PermissionMode)}
            options={PERMISSIONS.map((x) => ({ id: x.mode, label: x.name, description: x.desc }))} />
        </Row>
        <Row label={usable ? "Accounts and keys" : "Connect a model"} hint={usable ? "Add another subscription, provider or key." : "Use a subscription you already pay for, or Ollama. No API key needed."}>
          <QuickModelSetup onChoose={setKind} />
        </Row>
        <div className="ai-settings ai-settings-provider">{picker}{provider}</div>
        <Programs />
        <ProgramVersions />
      </Group>
    </section>
  );
  return (
    <section className="ai-settings" aria-label="AI models" data-testid="ai-settings">
      <div>
        <h2 className="t-heading">AI models</h2>
        <p className="t-desc">{active ? "Your selection applies to all chats on this device. Agent settings stay separate." : "Choose a subscription or use Ollama. No API key needed."}</p>
      </div>
      {usable && <ModelPicker label="Chat model" testID="ai-active-model" config={config} />}
      <QuickModelSetup onChoose={setKind} />
      {picker}
      {provider}
      <div className="fields">
        <span className="setting-label">What Based may do alone</span>
        <BasedPicker label="Permission" value={state.settings.permission} options={permissions} onChange={(v) => config.setPermission(v as PermissionMode)} />
        <p className="t-desc">{permission}</p>
      </div>
    </section>
  );
}

type PlanPanelProps = { config: AiConfig; on: boolean; /** Im Blatt des Kontos (NativeModels.tsx): Zeilen statt Sätze. */ sheet?: boolean; onUse?: () => void };
type Plan = "chatgpt" | "claude";
export const ChatGPTPanel = guarded("ChatGPTPanel", (p: PlanPanelProps) => <PlanPanel {...p} kind="chatgpt" />);
export const ClaudePlanPanel = guarded("ClaudePlanPanel", (p: PlanPanelProps) => <PlanPanel {...p} kind="claude" />);

/** Check the connected CLI, never collect account passwords in Based. Switching servers
 *  must invalidate even a successful check on a previous server. */
function PlanPanel({ config, on, kind, sheet = false, onUse }: PlanPanelProps & { kind: Plan }) {
  const ai = useSyncExternalStore(config.subscribe, config.getState);
  const [status, setStatus] = useState<ChatGPTStatus | ClaudePlanStatus>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState<string>();
  const [details, setDetails] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const client = config.codingClient();
  const name = kind === "claude" ? "Claude subscription" : "ChatGPT";
  const tool = kind === "claude" ? "Claude Code" : "Codex";
  const active = !ai.settings.compute && config.activeModel()?.kind === kind;
  const enable = (enabled: boolean) => kind === "claude" ? config.setClaudePlan(enabled) : config.setChatGPT(enabled);
  const check = () => setAttempt((x) => x + 1);
  useEffect(() => {
    setDetails(false);
    setStatus(undefined);
    setError(undefined);
    setCopied(undefined);
    if (!client) return;
    let alive = true;
    const pending = kind === "claude" ? client.claude() : client.chatgpt();
    const timeout = setTimeout(() => {
      if (alive) { alive = false; setError("Server check timed out. Check your connection and try again."); }
    }, 15_000);
    pending.then((s) => { if (alive) { setStatus(s); if (attempt && s.ready) void config.refreshProviders(); } }, (e: unknown) => { if (alive) setError(codingErrorMessage(e)); })
      .finally(() => clearTimeout(timeout));
    return () => { alive = false; clearTimeout(timeout); };
  }, [attempt, kind, client?.opts.url, client?.opts.token]);
  const canLogin = kind === "chatgpt" ? status && "login" in status && status.login === "none" && status.installed && status.fix === "codex login"
    : status && "loggedIn" in status && !status.loggedIn && status.installed && status.fix === "claude" && !ownClaudeSignIn(status.signIn);
  useEffect(() => {
    if (!status?.fix || canLogin) return;
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [status, canLogin]);
  const state = !client ? "no-server" : status?.ready ? "ready" : status ? "needs-setup" : error ? "error" : "checking";
  const usage = () => {
    if (isChatPanelOpen()) toggleChatPanel();
    window.location.hash = routeToHash({ name: "team", tab: "runtimes" });
  };
  const server = config.executionLocation() === "Your server";
  if (sheet && status?.ready) return (
    <div className="fields" data-testid={kind === "claude" ? "claude-plan-status" : "chatgpt-status"} data-state={state}>
      <Group>
        <Row label="Status"><Value>{active ? "Connected, in use" : "Connected"}</Value></Row>
        <Row label="Runs on"><Value>{server ? "Your server" : appShellPort() ? "Your Mac" : "This Mac"}</Value></Row>
      </Group>
      <div className="ai-actions">
        {server && <BasedButton variant="ghost" label="View usage" onClick={() => { onUse?.(); usage(); }} />}
        <BasedButton variant="ghost" label="Check connection" onClick={check} />
        {on && <BasedButton variant="danger" label={"Turn off " + name} onClick={() => { enable(false); onUse?.(); }} />}
        {!active && <BasedButton variant="primary" label="Use" onClick={() => { enable(true); onUse?.(); }} />}
      </div>
    </div>
  );
  return (
    <div className="fields" data-testid={kind === "claude" ? "claude-plan-status" : "chatgpt-status"} data-state={state}>
      {!client ? <>
        <p className="t-desc">Connect the Mac or server that uses your {name} account. Based will check it automatically.</p>
        <div className="ai-actions">
          <BasedButton label="Open Sync & server" onClick={() => {
            onUse?.();
            if (isChatPanelOpen()) toggleChatPanel();
            window.location.hash = routeToHash({ name: "settings", page: "sync" });
          }} />
        </div>
      </> : <>
        {canLogin && (kind === "chatgpt" ? <ChatGPTLogin target={client.opts} local={config.executionLocation() === "This Mac"} onReady={check} />
          : <ClaudeLogin target={client.opts} local={config.executionLocation() === "This Mac"} onReady={check} />)}
        {(!canLogin || details) && <p className="t-desc" role="status">{status?.fix && !details
          ? (!status.installed ? tool + " needs to be installed." : "login" in status && status.login === "apiKey"
            ? "Codex is using an API key. Switching accounts affects everyone using this server."
            : kind === "claude" && status && "signIn" in status && ownClaudeSignIn(status.signIn) ? "Sign in to Claude Code yourself, in a terminal on the connected computer."
            : "Finish setting up " + name + " on the connected computer.")
          : status?.summary ?? error ?? "Checking " + tool + "…"}</p>}
        {status?.fix && !details && <div className="ai-actions">
          <BasedButton variant="ghost" label={canLogin ? "Manual setup" : "Show setup instructions"} onClick={() => setDetails(true)} />
        </div>}
        {status?.fix && details && <>
          <p className="t-desc">Run this in Terminal on the connected computer, then return here.</p>
          <code className="ai-command">{status.fix}</code>
          <div className="ai-actions">
            <BasedButton label="Copy command" onClick={async () => setCopied(await copyText(status.fix!) ? "Copied" : "Select the command to copy it manually.")} />
            {copied && <span className="t-meta" role="status">{copied}</span>}
          </div>
        </>}
        {status?.ready && <p className="t-desc">{tool} can use your workspace through Based’s MCP tools.</p>}
      </>}
      <div className="ai-actions">
        {status?.ready && (active ? <span className="t-meta" role="status">In use</span> :
          <BasedButton variant="primary" label={"Use " + name} onClick={() => enable(true)} />)}
        {status?.ready && server && <BasedButton variant="ghost" label="View usage" onClick={usage} />}
        {client && <BasedButton variant="ghost" label="Check again" onClick={check} />}
        {on && <BasedButton variant="ghost" label={"Turn off " + name} onClick={() => enable(false)} />}
      </div>
    </div>
  );
}
