// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das geschützte Feld (docs/design/elements.md, „Zugang im Chat“): einmal als Antwort auf die Bitte eines Agenten, einmal
// zum selbst Hinterlegen. Der Wert lebt nur in diesem Formular und geht von hier an den Based-Server.
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { secretPlace, type SavedSecret, type SecretAsk, type SecretTarget } from "@based/brain/secrets";
import { BasedButton, BasedCheck, BasedField, BasedFormDialog, BasedInlineForm, BasedPicker } from "@based/ui/astryx";
import { StatusCircle } from "@based/ui";
import { SecretRequestError, secretsClient } from "./client.js";

export const useSecrets = () => { const c = secretsClient(); return useSyncExternalStore(c.subscribe, c.getState); };

const KEY_FILE_MAX = 20_000;
const valueLabel = (t: Pick<SecretTarget, "via" | "signIn">) => t.via === "ssh" ? "Private key or password" : t.signIn === "basic" ? "Password" : "API key or token";
/** Was Agenten danach ohne Rückfrage dürften; steht neben dem Haken und in der Liste. */
const freeText = (via: SecretTarget["via"]) => via === "ssh" ? "Agents run any command there without your approval." : "Agents change things there without your approval.";

/** Zustand von Wert, Passphrase und Fehler; `save` meldet, ob es geklappt hat. */
function useEntry(initial = "") {
  const [value, setValue] = useState(initial), [passphrase, setPassphrase] = useState(""), [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<{ field?: string | undefined; text: string }>();
  const run = async <T,>(job: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(true); setError(undefined);
    try { return await job(); }
    catch (e) {
      const field = e instanceof SecretRequestError ? e.field : undefined;
      if (field === "passphrase") setLocked(true);
      setError({ field, text: e instanceof Error ? e.message : "That didn’t work. Try again." });
      return undefined;
    } finally { setBusy(false); }
  };
  const problem = (field: string) => error?.field === field ? { error: error.text } : {};
  return { value, setValue: (v: string) => { setValue(v); if (error?.field === "value") setError(undefined); }, passphrase, setPassphrase, locked, busy, error, fail: (text: string) => setError({ field: "value", text }), run, problem,
    entry: { value, ...(locked && passphrase ? { passphrase } : {}) } };
}
type Entry = ReturnType<typeof useEntry>;

function ValueFields({ e, target, onEnter }: { e: Entry; target: Pick<SecretTarget, "via" | "signIn">; onEnter: () => void }) {
  return <>
    <BasedField label={valueLabel(target)} type="password" autoComplete="off" value={e.value} onChange={e.setValue} disabled={e.busy} onEnter={onEnter} {...e.problem("value")}
      {...(target.via === "ssh" ? { hint: "Paste the whole key, or choose its file." } : {})} />
    {target.via === "ssh" ? <span className="secret-file"><KeyFile e={e} /></span> : null}
    {e.locked ? <BasedField label="Passphrase of the key" type="password" autoComplete="off" value={e.passphrase} onChange={e.setPassphrase} disabled={e.busy} onEnter={onEnter} autoFocus {...e.problem("passphrase")} /> : null}
  </>;
}
function KeyFile({ e }: { e: Entry }) {
  const file = useRef<HTMLInputElement>(null);
  return <>
    <input ref={file} type="file" hidden tabIndex={-1} aria-hidden="true" data-testid="secret-file" onChange={async (event) => {
      const input = event.currentTarget, picked = input.files?.[0];
      input.value = "";
      if (!picked) return;
      if (picked.size > KEY_FILE_MAX) return e.fail("This file is too large for a key.");
      e.setValue(await picked.text());
    }} />
    <BasedButton label="Choose key file…" disabled={e.busy} onClick={() => file.current?.click()} />
  </>;
}
const General = ({ e, known }: { e: Entry; known: readonly string[] }) => e.error && !known.includes(e.error.field ?? "") ? <p className="t-desc" role="alert">{e.error.text}</p> : null;

/** Ein Agent bittet um einen Zugang. Wofür er gilt, steht fest: das hat der Server so vermerkt. */
export function SecretAskCard({ ask, more, onSettled }: { ask: SecretAsk; /** Danach arbeitet der Agent gleich weiter. */ more: boolean; onSettled?: (() => void) | undefined }) {
  const e = useEntry(), [user, setUser] = useState(""), [free, setFree] = useState(false);
  const named = ask.via === "https" && ask.signIn !== "basic" || ask.user !== undefined, ready = !!e.value && (named || !!user.trim());
  const save = async () => { if (ready && await e.run(() => secretsClient().add({ ask: ask.id, ...e.entry, ...(named ? {} : { user: user.trim() }), ...(free ? { free } : {}) }))) onSettled?.(); };
  const decline = async () => { if (await e.run(() => secretsClient().decline(ask.id).then(() => true))) onSettled?.(); };
  return <div className="secret-ask" role="group" aria-label={`Sign-in needed: ${ask.label}`} data-testid="secret-ask">
    <div className="chat-requests-head">
      <StatusCircle state="needs" size={16} />
      <div>
        <h3 className="t-label">Sign-in needed: {ask.label}</h3>
        <p className="t-desc">{ask.reason}</p>
      </div>
    </div>
    <div className="secret-ask-body">
      {named ? null : <BasedField label="User name" autoComplete="off" value={user} onChange={setUser} disabled={e.busy} {...e.problem("user")} />}
      <ValueFields e={e} target={ask} onEnter={() => void save()} />
      <BasedCheck label="Use without asking me each time" description={freeText(ask.via)} checked={free} onChange={setFree} disabled={e.busy} />
      <p className="t-desc">Stored encrypted on your Based server and used only for <strong className="secret-place">{secretPlace(ask)}</strong>. The AI never sees it.</p>
      <General e={e} known={["value", "passphrase", ...(named ? [] : ["user"])]} />
    </div>
    <div className="chat-requests-actions">
      <BasedButton label="Not now" disabled={e.busy} onClick={() => void decline()} />
      <BasedButton variant="primary" label={more ? "Save and continue" : "Save"} busy={e.busy} disabled={!ready} onClick={() => void save()} />
    </div>
  </div>;
}

const KINDS = [{ id: "ssh", label: "Server over SSH" }, { id: "bearer", label: "Service with an API key or token" }, { id: "basic", label: "Service with user name and password" }, { id: "header", label: "Service with its own header" }];

/** Selbst hinterlegen oder ersetzen. `dialog`: ohne eigene Stelle geöffnet (Menü im Chat am Telefon). */
export function SecretForm({ replace, ask, value, dialog, onClose, onSaved }: { replace?: SavedSecret | undefined; /** Antwort auf eine Bitte: das Ziel steht fest. */ ask?: SecretAsk | undefined; /** Schon eingefügt (aus einer Nachricht herausgenommen). */ value?: string | undefined; dialog?: boolean; onClose: () => void; onSaved: (saved: SavedSecret) => void }) {
  const e = useEntry(value), [kind, setKind] = useState(value && !value.includes("PRIVATE KEY") && !value.startsWith("PuTTY") ? "bearer" : "ssh");
  const [label, setLabel] = useState(""), [host, setHost] = useState(""), [port, setPort] = useState(""), [user, setUser] = useState(""), [header, setHeader] = useState(""), [free, setFree] = useState(false);
  const fixed = replace ?? ask, noUser = !!ask && ask.user === undefined && (ask.via === "ssh" || ask.signIn === "basic");
  const ssh = kind === "ssh", signs = fixed ? noUser : ssh || kind === "basic";
  const target: Partial<SecretTarget> & Pick<SecretTarget, "via"> = fixed ?? { via: ssh ? "ssh" : "https", host: host.trim(), ...(port.trim() ? { port: Number(port) } : {}), ...(signs ? { user: user.trim() } : {}), ...(ssh ? {} : { signIn: kind as "bearer" }), ...(kind === "header" ? { header: header.trim() } : {}) };
  const ready = !!e.value && (!signs || !!user.trim()) && (!!fixed || !!host.trim() && (kind !== "header" || !!header.trim()));
  const save = async () => {
    if (!ready) return;
    const saved = await e.run(() => replace ? secretsClient().replace(replace.id, e.entry) : secretsClient().add({ ...e.entry, ...(ask ? { ask: ask.id, ...(noUser ? { user: user.trim() } : {}) } : { target, label: label.trim() || host.trim() }), ...(free ? { free } : {}) }));
    if (saved) onSaved(saved);
  };
  const Frame = dialog ? BasedFormDialog : BasedInlineForm;
  const fields: ReactNode = <>
    {fixed ? null : <>
      <BasedPicker label="For" brief options={KINDS} value={kind} onChange={setKind} />
      <BasedField label="Name" placeholder={ssh ? "Web server" : "Hetzner API"} autoComplete="off" value={label} onChange={setLabel} disabled={e.busy} {...e.problem("label")} hint="Agents ask for it by this name." />
      <BasedField label="Host" placeholder={ssh ? "server.example.com" : "api.example.com"} autoComplete="off" value={host} onChange={setHost} disabled={e.busy} {...e.problem("host")} />
      <BasedField label="Port" placeholder={ssh ? "22" : "443"} inputMode="numeric" autoComplete="off" value={port} onChange={setPort} disabled={e.busy} {...e.problem("port")} />
      {kind === "header" ? <BasedField label="Header name" placeholder="X-API-Key" autoComplete="off" value={header} onChange={setHeader} disabled={e.busy} {...e.problem("header")} /> : null}
    </>}
    {signs ? <BasedField label="User name" autoComplete="off" value={user} onChange={setUser} disabled={e.busy} {...e.problem("user")} /> : null}
    <ValueFields e={e} target={target} onEnter={() => void save()} />
    {replace ? null : <BasedCheck label="Use without asking me each time" description={freeText(target.via)} checked={free} onChange={setFree} disabled={e.busy} />}
    <General e={e} known={["value", "passphrase", ...(signs ? ["user"] : []), ...(fixed ? [] : ["label", "host", "port", ...(kind === "header" ? ["header"] : [])])]} />
  </>;
  return <Frame title={replace ? `Replace “${replace.label}”` : ask ? `Sign-in needed: ${ask.label}` : "Password or key for agents"} testID="secret-form" busy={e.busy} onClose={onClose} onSubmit={() => void save()}
    subtitle={replace ? `Used only for ${secretPlace(replace)}. The AI never sees it.` : ask ? `${ask.reason} Used only for ${secretPlace(ask)}. The AI never sees it.` : "Agents can use it, but the AI never sees it. It is stored encrypted on your Based server."}
    actions={<>
      <BasedButton label="Cancel" disabled={e.busy} onClick={onClose} />
      <BasedButton variant="primary" label="Save" busy={e.busy} disabled={!ready} onClick={() => void save()} />
    </>}>{fields}</Frame>;
}
