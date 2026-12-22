// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedChip, BasedField, BasedShowMore, BasedTextArea } from "@based/ui/astryx";
import { parseModelList, providerInfo, type AiConfig, type ProviderKind } from "./aiConfig.js";
import { loadModels, modelServer, needsFreshKey } from "./modelCatalog.js";
import { CodeSignIn } from "./CodeSignIn.js";
import { openRouterFlow } from "./openRouterLogin.js";
import { oauthFetch } from "../connections/oauth.js";

export function ProviderEditor({ config, kind, onDone, onCancel }: {
  config: AiConfig; kind: ProviderKind; onDone?: (message: string) => void; onCancel?: (() => void) | undefined;
}) {
  const state = useSyncExternalStore(config.subscribe, config.getState);
  const info = providerInfo(kind);
  const provider = state.settings.providers[kind];
  const hasKey = state.hasKey[kind];
  const [key, setKey] = useState("");
  const [baseURL, setBaseURL] = useState(provider.baseURL);
  const [advanced, setAdvanced] = useState(false);
  const [models, setModels] = useState(provider.models.join(", "));
  const [busy, setBusy] = useState<"saving" | "reading" | "removing">();
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [catalog, setCatalog] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  const list = parseModelList(models);
  const base = modelServer(baseURL);
  const showServer = advanced || !info.needsKey || baseURL !== info.defaultBaseURL;
  const fresh = needsFreshKey(provider.baseURL, baseURL, hasKey);
  const missing = (!hasKey && info.needsKey || fresh) && !key.trim();
  const blocked = !!busy || !base || missing;
  const reset = () => { setError(undefined); setStatus(undefined); };
  const clearList = () => { reset(); setCatalog([]); setQuery(""); };

  const read = async (signedIn?: string) => {
    if (!signedIn && blocked || busy || !base) return false;
    clearList();
    setBusy("reading");
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const token = signedIn || key.trim() || (hasKey && !fresh ? await config.key(kind) : undefined);
      if (hasKey && !token) throw new Error("Could not read the saved key. Enter it again.");
      const items = await loadModels({ kind, server: base, key: token, signal: controller.signal });
      setCatalog(items);
      return true;
    } catch (e) {
      setAdvanced(true);
      setError(e instanceof Error ? e.message : "Could not load the list. You can still enter a model ID.");
      return false;
    } finally {
      clearTimeout(timeout);
      request.current = undefined;
      setBusy(undefined);
    }
  };
  const save = async () => {
    if (blocked || !base || !list.length) return;
    reset();
    setBusy("saving");
    try {
      await config.saveProvider(kind, { models: list, baseURL: base }, key);
      setKey("");
      setStatus("Saved");
      setCatalog([]);
      onDone?.(info.name + " settings saved.");
    } catch {
      setError("Could not save the model settings. Check your device’s encrypted storage and try again.");
    } finally { setBusy(undefined); }
  };

  const filtered = catalog.filter((m) => m.toLowerCase().includes(query.trim().toLowerCase()));
  return <form className={onDone ? "conn-form" : "fields"} onSubmit={(e) => { e.preventDefault(); if (list.length) void save(); else void read(); }}>
    <p className="t-desc">{info.hint}</p>
    {kind === "openrouter" && !key && (!hasKey || fresh) && <CodeSignIn testID="openrouter-login" resetKey={kind} site="openrouter.ai"
      startLabel="Sign in with OpenRouter" intro="OpenRouter creates a key for Based after you approve it. It is stored encrypted on this device."
      flow={() => openRouterFlow((k) => { setKey(k); void read(k).then((ok) => { if (ok) setStatus("Signed in. Choose your models, then save."); }); }, async () => { const f = await oauthFetch(); return f ? (u, i) => f(u, i) : undefined; })}
      onReady={() => {}} />}
    {(info.needsKey || info.optionalKey) && <BasedField type="password" label="API key" value={key} disabled={!!busy}
      autoComplete="off" onChange={(v) => { setKey(v); clearList(); }}
      placeholder={hasKey && !fresh ? "Saved. Enter a new key to replace it" : info.optionalKey && !fresh ? "Optional" : "Paste your key"}
      hint="Stored encrypted on this device. Loading models and sending messages use this key." />}
    {showServer && <BasedField type="url" label="Server" value={baseURL} autoComplete="off" required disabled={!!busy}
      onChange={(v) => { setBaseURL(v); clearList(); }} placeholder="https://…"
      {...(baseURL && !base ? { error: "Enter an HTTP or HTTPS API address without credentials, query or fragment." } : {})} />}
    {fresh && !key.trim() && <p className="t-desc" role="status">Enter a new key for this server. Based will not forward the stored key to a different address.</p>}
    <div className="ai-actions">
      <BasedButton label="Load models" disabled={blocked} busy={busy === "reading"} onClick={() => void read()} />
      {base && <span className="t-meta ai-command">From {new URL(base).host}</span>}
    </div>
    {catalog.length > 0 && <section className="model-catalog" aria-label="Available models">
      <p className="t-desc" role="status">Choose a chat model. The provider may also list models for other uses.</p>
      {catalog.length > 6 && <BasedField label="Search available models" labelHidden type="search" placeholder="Search available models" value={query} onChange={setQuery} />}
      {!filtered.length && <p className="t-desc">No matching model.</p>}
      <BasedShowMore items={filtered} limit={6} noun="models">
        {(shown) => <div className="ai-actions">{shown.map((model) => <BasedChip key={model} label={model} pressed={list.includes(model)}
          onChange={(on) => { setModels((on ? [...list, model] : list.filter((m) => m !== model)).join(", ")); reset(); }} />)}</div>}
      </BasedShowMore>
    </section>}
    {!advanced && <div className="ai-actions">
      <BasedButton variant="ghost" label={showServer ? "Enter model IDs" : "Edit server or enter model IDs"} onClick={() => setAdvanced(true)} />
    </div>}
    {!advanced && list.length > 0 && <p className="t-desc" role="status">Selected models · {list.join(", ")}</p>}
    {advanced && <BasedTextArea label="Models" value={models} onChange={(v) => { setModels(v); reset(); }} rows={2} disabled={!!busy}
      placeholder={info.modelsPlaceholder} hint="Choose above or enter IDs separated by commas. The first is the default for a new connection." required />}
    {error && <p className="chat-error t-desc" role="alert">{error}</p>}
    <div className={onDone ? "conn-form-actions" : "ai-actions"}>
      {onCancel && <BasedButton variant="ghost" label="Cancel" disabled={busy === "saving"} onClick={onCancel} />}
      {list.length > 0 && <BasedButton type="submit" label="Save" variant="primary" busy={busy === "saving"} disabled={blocked} />}
      {!onDone && hasKey && <BasedButton variant="ghost" label="Remove key" busy={busy === "removing"} disabled={!!busy} onClick={async () => {
        clearList();
        setBusy("removing");
        try { await config.setKey(kind, undefined); setKey(""); setStatus("Key removed"); }
        catch { setError("Could not remove the key. Check device storage."); }
        finally { setBusy(undefined); }
      }} />}
      {status && <span className="t-meta" role="status">{status}</span>}
    </div>
  </form>;
}
