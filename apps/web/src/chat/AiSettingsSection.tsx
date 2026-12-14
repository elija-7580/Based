// BSD-159: Einstellungen für die KI (BYOK) – Anbieter, Schlüssel, Modelle, Freigaben. Als eigene Sektion, damit
// Settings.tsx sie mit einer Zeile einbinden kann (`<AiSettingsSection />`); der Chat zeigt sie auch selbst.
// Schlüssel gehen nur in die verschlüsselte Ablage (shell/secrets.ts) und werden nie wieder angezeigt. Hier wird
// nichts ins Netz geschickt.
import { guarded } from "../shell/ViewBoundary.js";
import { Button } from "@astryxdesign/core/Button";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { codingErrorMessage, type ChatGPTStatus, type ClaudePlanStatus, type PermissionMode } from "@based/brain";
import { useEffect, useState, useSyncExternalStore } from "react";
import { aiConfig, parseModelList, PROVIDERS, providerInfo, type AiConfig, type ProviderKind } from "./aiConfig.js";
import "./chat.css";
import { BasedPicker, BasedSwitcher } from "@based/ui/astryx";

export const PERMISSIONS: { mode: PermissionMode; name: string; desc: string }[] = [
  { mode: "ask", name: "Ask every time", desc: "Confirm each action, also searching and reading" },
  { mode: "askEdits", name: "Ask before edits", desc: "Reads freely, asks before writing" },
  { mode: "free", name: "Work freely", desc: "Edits without asking — every change is one undo step" },
  { mode: "plan", name: "Plan first", desc: "Reads freely and proposes a plan; changes run only after you run the plan" },
];

export function AiSettingsSection({ config = aiConfig(), compact = false }: { config?: AiConfig; compact?: boolean }) {
  const state = useSyncExternalStore(config.subscribe, config.getState);
  const [kind, setKind] = useState<ProviderKind>(() => config.activeModel()?.kind ?? "anthropic");
  const info = providerInfo(kind);
  const p = state.settings.providers[kind];
  const [key, setKey] = useState("");
  const [models, setModels] = useState(p.models.join(", "));
  const [baseURL, setBaseURL] = useState(p.baseURL);
  const [saved, setSaved] = useState<string | undefined>();

  const pick = (k: ProviderKind) => {
    setKind(k);
    setKey("");
    setModels(state.settings.providers[k].models.join(", "));
    setBaseURL(state.settings.providers[k].baseURL);
    setSaved(undefined);
  };

  const save = async () => {
    config.setProvider(kind, { models: parseModelList(models), baseURL: baseURL.trim() });
    if (key.trim()) await config.setKey(kind, key);
    setKey("");
    const list = parseModelList(models);
    if (list.length > 0 && !config.models().some((m) => m.ref === state.settings.model && m.usable)) config.setModel(`${kind}/${list[0]}`);
    setSaved("Saved");
  };

  const hasKey = state.hasKey[kind];
  const needsKey = info.needsKey && !hasKey && !key.trim();
  return (
    <section className={"ai-settings" + (compact ? " compact" : "")} aria-labelledby="ai-settings-title" data-testid="ai-settings">
      <div>
        <h2 className="t-heading" id="ai-settings-title">AI models</h2>
        <p className="t-desc">
          Use your own API key or a model on this computer. Keys are stored encrypted in this browser and only sent to the provider you choose — when you send a message.
        </p>
      </div>
      {/* Sechs Anbieter: mehr als fünf Einträge sind laut Element-System ein Menü, kein Umschalter. */}
      <BasedPicker label="Provider" value={kind} onChange={(v) => pick(v as ProviderKind)} testID="ai-provider"
        options={PROVIDERS.map((x) => ({ id: x.kind, label: x.name }))} />
      <p className="t-desc">{info.hint}{kind === "ollama" ? " Ollama must allow this app's address (OLLAMA_ORIGINS)." : ""}</p>
      {kind === "claude" ? <ClaudePlanPanel config={config} on={p.models.length > 0} /> : info.viaServer ? <ChatGPTPanel config={config} on={p.models.length > 0} /> : (
      <form className="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {info.needsKey || info.optionalKey ? (
          <TextInput
            type="password"
            label="API key"
            value={key}
            onChange={setKey}
            autoComplete="off"
            placeholder={hasKey ? "Saved — enter a new key to replace it" : info.optionalKey ? "Optional" : "Paste your key"}
            description={hasKey ? "A key is saved for this provider." : undefined}
          />
        ) : null}
        <TextInput type="url" label="Server" value={baseURL} onChange={setBaseURL} placeholder="https://…" />
        <TextArea label="Models" value={models} onChange={setModels} placeholder={info.modelsPlaceholder} description="The first one is used unless you pick another in the chat." />
        <div className="ai-actions">
          <Button type="submit" variant="primary" label="Save" isDisabled={needsKey || !baseURL.trim() || parseModelList(models).length === 0} />
          {hasKey ? <Button variant="ghost" label="Remove key" onClick={() => void config.setKey(kind, undefined).then(() => setSaved("Key removed"))} /> : null}
          {saved ? <span className="t-meta" role="status">{saved}</span> : null}
        </div>
      </form>
      )}
      <div className="fields">
        <span className="setting-label" id="ai-permission">What Based may do alone</span>
        <BasedSwitcher label="What Based may do alone" value={state.settings.permission} onChange={(v) => config.setPermission(v as PermissionMode)} fill={compact}
          items={PERMISSIONS.map((x) => ({ id: x.mode, label: x.name }))} />
        <p className="t-desc">{PERMISSIONS.find((x) => x.mode === state.settings.permission)?.desc}</p>
      </div>
    </section>
  );
}

/**
 * BSD-257: ChatGPT über die Codex-CLI des based-servers. Zeigt nur, was der Server über `codex login status` meldet,
 * und den Befehl zum Beheben; die Anmeldung selbst macht `codex login` im Terminal (Based sieht keine Token).
 */
export const ChatGPTPanel = guarded("ChatGPTPanel", ChatGPTPanelContent);
function ChatGPTPanelContent({ config, on }: { config: AiConfig; on: boolean }) {
  const [status, setStatus] = useState<ChatGPTStatus | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [n, setN] = useState(0);
  const client = config.codingClient();
  useEffect(() => {
    if (!client) return;
    let alive = true;
    setError(undefined);
    client.chatgpt().then((s) => { if (alive) setStatus(s); }, (e: unknown) => { if (alive) { setStatus(undefined); setError(codingErrorMessage(e)); } });
    return () => { alive = false; };
  }, [n, !!client]); // neu prüfen nur auf Knopfdruck
  if (!client) {
    return <p className="t-desc" data-testid="chatgpt-status" data-state="no-server">Connect a based-server in Settings → Sync & server first. Codex runs there, signed in with your ChatGPT account.</p>;
  }
  const state = status?.ready ? "ready" : status ? "needs-setup" : error ? "error" : "checking";
  return (
    <div className="fields" data-testid="chatgpt-status" data-state={state}>
      <p className="t-desc" role="status">{status?.summary ?? error ?? "Checking Codex on the server…"}</p>
      {status?.fix ? <p className="t-desc">Run on the server: <code className="ai-command">{status.fix}</code></p> : null}
      <p className="t-desc">Low, Auto and High in the chat pick how hard Codex thinks. Codex can use your workspace through Based's MCP tools.</p>
      <div className="ai-actions">
        {on
          ? <Button variant="ghost" label="Turn off ChatGPT" onClick={() => config.setChatGPT(false)} />
          : <Button variant="primary" label="Use ChatGPT" isDisabled={!status?.ready} onClick={() => config.setChatGPT(true)} />}
        <Button variant="ghost" label="Check again" onClick={() => setN((x) => x + 1)} />
        {on ? <span className="t-meta">In use</span> : null}
      </div>
    </div>
  );
}

/**
 * Claude-Abo über Claude Code auf dem based-server (wie ChatGPT über Codex). Zeigt nur, was der Server meldet,
 * und den Befehl zum Beheben; die Anmeldung selbst macht `claude` im Terminal (Based sieht keine Token).
 */
export const ClaudePlanPanel = guarded("ClaudePlanPanel", ClaudePlanPanelContent);
function ClaudePlanPanelContent({ config, on }: { config: AiConfig; on: boolean }) {
  const [status, setStatus] = useState<ClaudePlanStatus | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [n, setN] = useState(0);
  const client = config.codingClient();
  useEffect(() => {
    if (!client) return;
    let alive = true;
    setError(undefined);
    client.claude().then((s) => { if (alive) setStatus(s); }, (e: unknown) => { if (alive) { setStatus(undefined); setError(codingErrorMessage(e)); } });
    return () => { alive = false; };
  }, [n, !!client]); // neu prüfen nur auf Knopfdruck
  if (!client) {
    return <p className="t-desc" data-testid="claude-plan-status" data-state="no-server">Needs the Based app on your Mac, or a based-server connected in Settings → Sync & server. Claude Code runs there, logged in with your Claude account.</p>;
  }
  const state = status?.ready ? "ready" : status ? "needs-setup" : error ? "error" : "checking";
  return (
    <div className="fields" data-testid="claude-plan-status" data-state={state}>
      <p className="t-desc" role="status">{status?.summary ?? error ?? "Checking Claude Code…"}</p>
      {status?.fix ? <p className="t-desc">Run in a terminal there: <code className="ai-command">{status.fix}</code></p> : null}
      <p className="t-desc">Claude Code picks the model your plan includes. It can use your workspace through Based's MCP tools.</p>
      <div className="ai-actions">
        {on
          ? <Button variant="ghost" label="Turn off Claude plan" onClick={() => config.setClaudePlan(false)} />
          : <Button variant="primary" label="Use Claude plan" isDisabled={!status?.ready} onClick={() => config.setClaudePlan(true)} />}
        <Button variant="ghost" label="Check again" onClick={() => setN((x) => x + 1)} />
        {on ? <span className="t-meta">In use</span> : null}
      </div>
    </div>
  );
}
