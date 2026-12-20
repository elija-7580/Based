// BSD-159: Einstellungen für die KI (BYOK) – Anbieter, Schlüssel, Modelle, Freigaben. Als eigene Sektion, damit
// Settings.tsx sie mit einer Zeile einbinden kann (`<AiSettingsSection />`); der Chat zeigt sie auch selbst.
// Schlüssel liegen in der verschlüsselten Ablage. Nur „Load models“ fragt die Liste beim API-Anbieter ab.
import { guarded } from "../shell/ViewBoundary.js";
import { copyText } from "../shell/copyText.js";
import { routeToHash } from "../shell/router.js";
import { isChatPanelOpen, toggleChatPanel } from "./panel.js";
import { ModelPicker } from "./ModelPicker.js";
import { ProviderEditor } from "./ProviderEditor.js";
import { codingErrorMessage, type ChatGPTStatus, type ClaudePlanStatus, type PermissionMode } from "@based/brain";
import { useEffect, useState, useSyncExternalStore } from "react";
import { aiConfig, PROVIDERS, providerInfo, type AiConfig, type ProviderKind } from "./aiConfig.js";
import "./chat.css";
import { BasedButton, BasedPicker, BasedSwitcher } from "@based/ui/astryx";

export const PERMISSIONS: { mode: PermissionMode; name: string; desc: string }[] = [
  { mode: "ask", name: "Ask every time", desc: "Confirm each action, also searching and reading" },
  { mode: "askEdits", name: "Ask before edits", desc: "Reads freely, asks before writing" },
  { mode: "free", name: "Work freely", desc: "Edits without asking — every change is one undo step" },
  { mode: "plan", name: "Plan first", desc: "Reads freely and proposes a plan; changes run only after you run the plan" },
];

export type QuickProvider = "chatgpt" | "claude" | "ollama";

export function QuickModelSetup({ onChoose }: { onChoose: (kind: QuickProvider) => void }) {
  return <div className="ai-actions" role="group" aria-label="Quick setup">
    <BasedButton label="ChatGPT" onClick={() => onChoose("chatgpt")} />
    <BasedButton label="Claude subscription" onClick={() => onChoose("claude")} />
    <BasedButton label="Ollama" onClick={() => onChoose("ollama")} />
  </div>;
}

export function AiSettingsSection({ config = aiConfig(), compact = false, initialKind }: { config?: AiConfig; compact?: boolean; initialKind?: ProviderKind }) {
  const state = useSyncExternalStore(config.subscribe, config.getState);
  const [kind, setKind] = useState<ProviderKind>(() => initialKind ?? config.activeModel()?.kind ?? "anthropic");
  const info = providerInfo(kind);
  const p = state.settings.providers[kind];
  const active = config.activeModel();
  useEffect(() => { if (!state.loaded) void config.load(); }, [config, state.loaded]);
  const permissions = PERMISSIONS.map((x) => ({ id: x.mode, label: x.name }));
  return (
    <section className="ai-settings" aria-label="AI models" data-testid="ai-settings">
      <div>
        <h2 className="t-heading">AI models</h2>
        <p className="t-desc">{active ? "Your selection applies to all chats on this device. Agent settings stay separate." : "Use a subscription, an API key or a local model."}</p>
      </div>
      {(active || config.models().some(m => m.usable)) && <ModelPicker label="Chat model" testID="ai-active-model" config={config} />}
      {!active && <QuickModelSetup onChoose={setKind} />}
      <BasedPicker label="Provider" value={kind} onChange={(v) => setKind(v as ProviderKind)} testID="ai-provider"
        options={PROVIDERS.map((x) => ({ id: x.kind, label: x.kind === "claude" ? "Claude subscription" : x.name }))} />
      {info.viaServer ? <>
        <p className="t-desc">{info.hint} No API key required.</p>
        <p className="t-desc">{kind === "chatgpt" ? "Thinking levels change reasoning effort. Standard uses medium effort." : "Claude Code selects the model automatically."}</p>
        {kind === "claude" ? <ClaudePlanPanel config={config} on={p.models.length > 0} /> : <ChatGPTPanel config={config} on={p.models.length > 0} />}
      </> : <ProviderEditor key={kind} config={config} kind={kind} />}
      <div className="fields">
        <span className="setting-label">What Based may do alone</span>
        {compact ? <BasedPicker label="Permission" value={state.settings.permission} options={permissions}
          onChange={(v) => config.setPermission(v as PermissionMode)} /> :
          <BasedSwitcher label="What Based may do alone" value={state.settings.permission} onChange={(v) => config.setPermission(v as PermissionMode)} items={permissions} />}
        <p className="t-desc">{PERMISSIONS.find((x) => x.mode === state.settings.permission)?.desc}</p>
      </div>
    </section>
  );
}

type PlanPanelProps = { config: AiConfig; on: boolean };
type Plan = "chatgpt" | "claude";
export const ChatGPTPanel = guarded("ChatGPTPanel", (p: PlanPanelProps) => <PlanPanel {...p} kind="chatgpt" />);
export const ClaudePlanPanel = guarded("ClaudePlanPanel", (p: PlanPanelProps) => <PlanPanel {...p} kind="claude" />);

/** Check the connected CLI, never collect account passwords in Based. Switching servers
 *  must invalidate even a successful check on a previous server. */
function PlanPanel({ config, on, kind }: PlanPanelProps & { kind: Plan }) {
  const ai = useSyncExternalStore(config.subscribe, config.getState);
  const [status, setStatus] = useState<ChatGPTStatus | ClaudePlanStatus>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const client = config.codingClient();
  const name = kind === "claude" ? "Claude subscription" : "ChatGPT";
  const tool = kind === "claude" ? "Claude Code" : "Codex";
  const active = !ai.settings.compute && config.activeModel()?.kind === kind;
  const enable = (enabled: boolean) => kind === "claude" ? config.setClaudePlan(enabled) : config.setChatGPT(enabled);
  const check = () => setAttempt((x) => x + 1);
  useEffect(() => {
    setStatus(undefined);
    setError(undefined);
    setCopied(undefined);
    if (!client) return;
    let alive = true;
    const pending = kind === "claude" ? client.claude() : client.chatgpt();
    const timeout = setTimeout(() => {
      if (alive) { alive = false; setError("Server check timed out. Check your connection and try again."); }
    }, 15_000);
    pending.then((s) => { if (alive) setStatus(s); }, (e: unknown) => { if (alive) setError(codingErrorMessage(e)); })
      .finally(() => clearTimeout(timeout));
    return () => { alive = false; clearTimeout(timeout); };
  }, [attempt, kind, client?.opts.url, client?.opts.token]);
  useEffect(() => {
    if (!status?.fix) return;
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [status]);
  const state = !client ? "no-server" : status?.ready ? "ready" : status ? "needs-setup" : error ? "error" : "checking";
  return (
    <div className="fields" data-testid={kind === "claude" ? "claude-plan-status" : "chatgpt-status"} data-state={state}>
      {!client ? <>
        <p className="t-desc">Connect the Mac or Based server where you use {tool}. Sign in to {tool} on that computer. Based cannot sign in to your subscription in this browser.</p>
        <div className="ai-actions">
          <BasedButton label="Open Sync & server" onClick={() => {
            if (isChatPanelOpen()) toggleChatPanel();
            window.location.hash = routeToHash({ name: "settings", page: "sync" });
          }} />
        </div>
      </> : <>
        <p className="t-desc" role="status">{status?.summary ?? error ?? "Checking " + tool + "…"}</p>
        {status?.fix && <>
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
        {status?.ready && config.executionLocation() === "Your server" && <BasedButton variant="ghost" label="View usage" onClick={() => {
          if (isChatPanelOpen()) toggleChatPanel();
          window.location.hash = routeToHash({ name: "team", tab: "runtimes" });
        }} />}
        {client && <BasedButton variant="ghost" label="Check again" onClick={check} />}
        {on && <BasedButton variant="ghost" label={"Turn off " + name} onClick={() => enable(false)} />}
      </div>
    </div>
  );
}
