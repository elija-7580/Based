// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedChip, BasedConfirm, BasedField, BasedInlineStatus, BasedShowMore, BasedTextArea } from "@based/ui/astryx";
import { parseModelList, providerInfo, type AiConfig, type ProviderKind } from "./aiConfig.js";
import { KEY_NEEDS_HTTPS, keyNeedsHttps, loadModels, modelServer, needsFreshKey } from "./modelCatalog.js";
import { CodeSignIn } from "./CodeSignIn.js";
import { openRouterFlow } from "./openRouterLogin.js";
import { oauthFetch } from "../connections/oauth.js";
import { ShareCheck, useShare } from "../connections/ShareCheck.js";

/** Die Ablage dieses Geräts nahm es nicht an: Nach dem Neuladen gilt wieder der alte Stand. */
const SESSION_ONLY = "Used until you close Based. This device has no room to save it.";

class ShareProblem extends Error {}

export function ProviderEditor({ config, kind, onDone, onCancel, removable = !onDone }: {
  config: AiConfig; kind: ProviderKind; onDone?: (message: string) => void; onCancel?: (() => void) | undefined; /** Der gespeicherte Schlüssel lässt sich hier auch entfernen. */ removable?: boolean;
}) {
  const state = useSyncExternalStore(config.subscribe, config.getState);
  const info = providerInfo(kind);
  const provider = state.settings.providers[kind];
  const hasKey = state.hasKey[kind];
  const shared = config.sharedKey(kind);
  // Von einem anderen Gerät abgelegt: hier gibt es nur Adresse und Modelle, der Schlüssel bleibt am Server.
  const remote = !hasKey && shared !== undefined;
  const [key, setKeyText] = useState("");
  /** Für welchen Server der Schlüssel im Feld gilt; `undefined`, solange noch keine gültige Adresse dasteht. */
  const keyFor = useRef<string | undefined>(undefined);
  /** Rückfrage vor „Remove key“: der Schlüssel lässt sich nicht zurückholen. */
  const [removing, setRemoving] = useState(false);
  const [dropped, setDropped] = useState(false);
  // Was vom Server oder aus der Ablage erst nachkommt, steht dann auch hier, solange niemand etwas geändert hat.
  const savedURL = (remote && shared.baseURL) || provider.baseURL, savedModels = (remote ? shared.models : provider.models).join(", ");
  // Je Feld gemerkt: Wer nur die Modelle ändert, bekommt eine neue Adresse aus einem anderen Fenster trotzdem.
  const touched = useRef({ server: false, models: false });
  const [baseURL, setBaseURL] = useState(savedURL);
  const share = useShare(config.canShareKey(kind, baseURL), shared !== undefined || !hasKey);
  const [advanced, setAdvanced] = useState(false);
  const [models, setModelText] = useState(savedModels);
  const setModels = (text: string) => { touched.current.models = true; setModelText(text); };
  // Ein getippter Schlüssel gehört zu der Adresse, die dabei dastand.
  useEffect(() => { if (!touched.current.server && !keyFor.current) setBaseURL(savedURL); }, [savedURL]);
  useEffect(() => { if (!touched.current.models) setModelText(savedModels); }, [savedModels]);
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
  const fresh = needsFreshKey(remote ? shared.baseURL ?? info.defaultBaseURL : provider.baseURL, baseURL, hasKey || remote);
  // Der Server behält seinen Schlüssel, solange er dort bleiben soll und die Adresse dieselbe ist.
  const kept = remote && share.on && !fresh;
  const missing = (!hasKey && info.needsKey && !kept || fresh) && !key.trim();
  const open = !!base && (info.needsKey || !!key.trim() || (hasKey || remote) && !fresh) && keyNeedsHttps(base);
  const blocked = !!busy || !base || missing || open;
  // Die Liste holt dieses Gerät beim Anbieter und braucht dafür den Schlüssel selbst.
  const unreadable = blocked || remote && !key.trim();
  const reset = () => { setError(undefined); setStatus(undefined); };
  const setKey = (v: string) => { setKeyText(v); setDropped(false); keyFor.current = v && base ? new URL(base).origin : undefined; };
  /** Ein eingetippter Schlüssel gehört dem Server, für den er eingegeben wurde; ein anderer bekommt ihn nicht. */
  const changeServer = (v: string) => {
    touched.current.server = true;
    setBaseURL(v);
    clearList();
    const next = modelServer(v);
    const origin = next && new URL(next).origin;
    // Derselbe Server, jetzt über https: genau darum bittet die Meldung am Feld.
    if (key && origin && keyFor.current?.replace(/^http:/, "https:") === origin) keyFor.current = origin;
    if (key && keyFor.current && origin && origin !== keyFor.current) { setKey(""); setDropped(true); }
  };
  /** Erst Schlüssel, dann Adresse eingetippt: mit dem Verlassen des Felds steht fest, zu welchem Server er gehört. */
  const settleServer = () => { if (key && base) keyFor.current ??= new URL(base).origin; };
  const clearList = () => { reset(); setCatalog([]); setQuery(""); };

  const read = async (signedIn?: string) => {
    if (!signedIn && unreadable || busy || !base) return false;
    clearList();
    settleServer();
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
    let onServer = false;
    try {
      // Zuerst der Server: lehnt er ab, bleibt das Formular mit dem eingegebenen Schlüssel stehen.
      if (share.on) await config.shareKey(kind, { models: list, baseURL: base }, key).catch((e: unknown) => { throw new ShareProblem(e instanceof Error ? e.message : String(e)); });
      onServer = share.on;
      const lasting = kept && !key.trim() || await config.saveProvider(kind, { models: list, baseURL: base }, key);
      if (shared && share.offered && !share.on) await config.unshareKey(kind).catch((e: unknown) => { throw new ShareProblem(e instanceof Error ? e.message : String(e)); });
      setKey("");
      touched.current = { server: false, models: false };
      setStatus(lasting ? "Saved" : SESSION_ONLY);
      setCatalog([]);
      onDone?.(lasting ? info.name + " settings saved." : SESSION_ONLY);
    } catch (e) {
      setError(e instanceof ShareProblem ? e.message : onServer ? "Saved on your Based server, but not on this device. Check this device’s encrypted storage and save again." : "Could not save the model settings. Check your device’s encrypted storage and try again.");
    } finally { setBusy(undefined); }
  };

  const removeKey = async () => {
    clearList();
    setBusy("removing");
    try { await config.setKey(kind, undefined); setKey(""); setStatus(shared ? "Key removed from this device. Your Based server still has it." : "Key removed"); }
    catch { setError("Could not remove the key. Check device storage."); }
    finally { setBusy(undefined); }
  };

  const filtered = catalog.filter((m) => m.toLowerCase().includes(query.trim().toLowerCase()));
  return <><form className={onDone ? "conn-form" : "fields"} onSubmit={(e) => { e.preventDefault(); if (list.length) void save(); else void read(); }}>
    <p className="t-desc">{info.hint}</p>
    {state.keysUnreadable && !hasKey && (info.needsKey || info.optionalKey) && <BasedInlineStatus message="Couldn’t read the keys saved on this device."
      action={<BasedButton variant="ghost" label="Try again" onClick={() => void config.load()} />} />}
    {kind === "openrouter" && base && new URL(base).origin === new URL(info.defaultBaseURL).origin && !key && !kept && (!hasKey || fresh) && <CodeSignIn testID="openrouter-login" resetKey={kind + base} site="openrouter.ai"
      startLabel="Sign in with OpenRouter" intro={`OpenRouter creates a key for Based after you approve it.${share.offered ? "" : " It is stored encrypted on this device."}`}
      flow={() => openRouterFlow((k) => { setKey(k); void read(k).then((ok) => { if (ok) setStatus("Signed in. Choose your models, then save."); }); }, async () => { const f = await oauthFetch(); return f ? (u, i) => f(u, i) : undefined; })}
      onReady={() => {}} />}
    {(info.needsKey || info.optionalKey) && <BasedField type="password" label="API key" value={key} disabled={!!busy}
      autoComplete="off" onChange={(v) => { setKey(v); clearList(); }}
      placeholder={(hasKey || kept) && !fresh ? "Saved. Enter a new key to replace it" : info.optionalKey && !fresh ? "Optional" : "Paste your key"}
      hint={remote ? "The key is on your Based server. Enter it again only to replace it or to load the list of models." : `${share.offered ? "" : "Stored encrypted on this device. "}Loading models and sending messages use this key.`} />}
    {showServer && <div onBlur={settleServer}><BasedField type="url" label="Server" value={baseURL} autoComplete="off" required disabled={!!busy}
      onChange={changeServer} placeholder="https://…"
      {...(baseURL && !base ? { error: "Enter an HTTP or HTTPS API address without credentials, query or fragment." } : open ? { error: KEY_NEEDS_HTTPS } : {})} /></div>}
    {dropped && !fresh && <p className="t-desc" role="status">The server changed. Enter the key for this server.</p>}
    {fresh && !key.trim() && <p className="t-desc" role="status">Enter a new key for this server. Based will not forward the stored key to a different address.</p>}
    <div className="ai-actions">
      <BasedButton label="Load models" disabled={unreadable} busy={busy === "reading"} onClick={() => void read()} />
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
    {(info.needsKey || info.optionalKey) && <ShareCheck share={share} disabled={!!busy} then="Chat on your other devices and your agents can use it." />}
    {error && <p className="chat-error t-desc" role="alert">{error}</p>}
    <div className={onDone ? "conn-form-actions" : "ai-actions"}>
      {onCancel && <BasedButton variant="ghost" label="Cancel" disabled={busy === "saving"} onClick={onCancel} />}
      {list.length > 0 && <BasedButton type="submit" label="Save" variant="primary" busy={busy === "saving"} disabled={blocked} />}
      {removable && hasKey && <BasedButton variant="ghost" label="Remove key" busy={busy === "removing"} disabled={!!busy} onClick={() => setRemoving(true)} />}
      {status && <span className="t-meta" role="status">{status}</span>}
    </div>
  </form>
  <BasedConfirm open={removing} title={`Remove the ${info.name} key?`} actionLabel="Remove key" onClose={() => setRemoving(false)}
    description={shared ? "It is deleted from this device. Your Based server still has it." : `It is deleted from this device. To use ${info.name} here again, you need to enter it again.`}
    onConfirm={() => { setRemoving(false); void removeKey(); }} /></>;
}
