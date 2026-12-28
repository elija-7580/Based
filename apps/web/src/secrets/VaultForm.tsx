// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Connections → „Password vaults“: verbinden, neu anmelden, trennen (docs/connections.md, „Tresore“).
// Was hier getippt wird, geht einmal an den Based-Server und steht danach nirgends in der App.
import { useState } from "react";
import type { SavedVault, VaultKind } from "@based/brain/secrets";
import { BasedButton, BasedConfirm, BasedField, BasedInlineForm, BasedMenu, BasedPicker } from "@based/ui/astryx";
import { Group, Lines, Note, Row } from "../screens/settings/parts.js";
import { SecretRequestError, secretsClient, type VaultSignIn } from "./client.js";
import { useSecrets } from "./SecretForm.js";

interface Field { id: string; label: string; hint?: string; placeholder?: string; secret?: true; optional?: true; /** Wo der Tresor liegt und wo gesucht wird. Beim neuen Anmelden bleibt das, wie es war. */ place?: true }
interface Offer { id: string; kind: VaultKind; label: string; /** Woher die Anmeldung kommt. */ about: string; /** Was sie dem Server öffnet. */ scope: string; fields: readonly Field[] }

const address = (placeholder: string, hint?: string): Field => ({ id: "url", label: "Address", placeholder, place: true, ...(hint ? { hint } : {}) });
const OWN_ACCOUNT = "Your Based server can open everything in this account. Best use a separate account for Based and share only what agents need with it.";
const account: readonly Field[] = [
  { id: "clientId", label: "client_id", placeholder: "user.xxxxxxxx-xxxx-…" },
  { id: "clientSecret", label: "client_secret", secret: true },
  { id: "password", label: "Master password", secret: true, hint: "Used once to unlock the vault, not saved." },
];
const API_KEY = "Open the web vault, then Settings → Security → Keys → View API key.";
const kvPlace: readonly Field[] = [
  { id: "mount", label: "Secrets engine", placeholder: "secret", optional: true, place: true, hint: "Name of the KV engine. Empty means “secret”." },
  { id: "path", label: "Folder", placeholder: "agents", optional: true, place: true, hint: "Only look below this path." },
  { id: "namespace", label: "Namespace", optional: true, place: true },
];
const POLICY = "Give it a policy with “read” and “list” only for what agents may use.";
/** Reihenfolge der Auswahl. Eine Art kann mehrmals vorkommen, wenn man sich dort verschieden anmeldet. */
export const VAULT_OFFERS: readonly Offer[] = [
  { id: "vaultwarden", kind: "bitwarden", label: "Vaultwarden", about: API_KEY, scope: OWN_ACCOUNT, fields: [address("https://vault.example.com"), ...account] },
  { id: "bitwarden", kind: "bitwarden", label: "Bitwarden", about: API_KEY, scope: OWN_ACCOUNT, fields: [address("https://vault.bitwarden.com", "For accounts in Europe: https://vault.bitwarden.eu"), ...account] },
  { id: "onepassword", kind: "onepassword", label: "1Password", about: "On 1password.com, create a service account under Developer and choose the vaults it may read.", scope: "Based sees only the vaults you choose there.",
    fields: [{ id: "token", label: "Service account token", placeholder: "ops_…", secret: true }] },
  { id: "onepassword-connect", kind: "onepassword-connect", label: "1Password Connect", about: "For a Connect server of your own. Create an access token for it on 1password.com.", scope: "Based sees only the vaults this token may read.",
    fields: [address("https://connect.example.com"), { id: "token", label: "Access token", secret: true }] },
  { id: "kv", kind: "kv", label: "HashiCorp Vault or OpenBao, with a token", about: "Reads KV secrets engines, version 1 and 2.", scope: POLICY,
    fields: [address("https://vault.example.com:8200"), { id: "token", label: "Token", secret: true, hint: "Based renews it while it is in use." }, ...kvPlace] },
  { id: "kv-role", kind: "kv", label: "HashiCorp Vault or OpenBao, with AppRole", about: "Reads KV secrets engines, version 1 and 2.", scope: POLICY,
    fields: [address("https://vault.example.com:8200"), { id: "roleId", label: "Role ID" }, { id: "secretId", label: "Secret ID", secret: true }, ...kvPlace] },
  { id: "infisical", kind: "infisical", label: "Infisical", about: "Create a machine identity with Universal Auth and add it to the project.", scope: "Based sees only this environment of the project.",
    fields: [{ ...address("https://app.infisical.com"), hint: "In Europe: https://eu.infisical.com. Your own server works too." }, { id: "clientId", label: "Client ID" }, { id: "clientSecret", label: "Client secret", secret: true },
      { id: "project", label: "Project ID", place: true }, { id: "environment", label: "Environment", placeholder: "prod", place: true }, { id: "path", label: "Folder", placeholder: "/", optional: true, place: true }] },
];
const nameOf = (o: Offer) => o.label.split(",")[0]!;
const CLOUD: Record<string, string> = { bitwarden: "https://vault.bitwarden.com", infisical: "https://app.infisical.com" };

export function VaultForm({ again, onClose }: { /** Neu anmelden: Art und Ort stehen fest. */ again?: SavedVault | undefined; onClose: () => void }) {
  const offers = again ? VAULT_OFFERS.filter((o) => o.kind === again.kind && (again.kind !== "bitwarden" || o.id === "bitwarden")) : VAULT_OFFERS;
  const [id, setID] = useState(offers[0]!.id), offer = offers.find((o) => o.id === id)!;
  const [values, setValues] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [error, setError] = useState<{ field?: string | undefined; text: string }>();
  const fields = offer.fields.filter((f) => !again || !f.place), value = (f: Field) => values[f.id] ?? (f.id === "url" ? CLOUD[offer.id] ?? "" : "");
  const ready = fields.every((f) => f.optional || value(f).trim());
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true); setError(undefined);
    // Nur, was zu dieser Art gehört: beim Wechseln bleibt Getipptes stehen, geht aber nicht mit.
    const input = { ...Object.fromEntries(fields.filter((f) => value(f).trim()).map((f) => [f.id, f.id === "password" ? value(f) : value(f).trim()])), kind: offer.kind, label: again?.label ?? nameOf(offer) } as VaultSignIn;
    try { await secretsClient().connectVault(input, again?.id); onClose(); }
    catch (e) { setError({ field: e instanceof SecretRequestError ? e.field : undefined, text: e instanceof Error ? e.message : "That didn’t work. Try again." }); setBusy(false); }
  };
  const known = fields.some((f) => f.id === error?.field);
  return <BasedInlineForm title={again ? `Sign in to “${again.label}” again` : "Connect a password vault"} subtitle={offer.about} testID="vault-form" busy={busy} onClose={onClose} onSubmit={() => void save()}
    actions={<>
      <BasedButton label="Cancel" disabled={busy} onClick={onClose} />
      <BasedButton variant="primary" label={again ? "Sign in" : "Connect"} busy={busy} disabled={!ready} onClick={() => void save()} />
    </>}>
    {offers.length > 1 ? <BasedPicker label="Vault" brief options={offers} value={id} onChange={(next) => { setID(next); setError(undefined); }} /> : null}
    {fields.map((f) => <BasedField key={f.id} label={f.optional ? `${f.label} (optional)` : f.label} type={f.secret ? "password" : "text"} autoComplete="off" {...(f.id === "url" ? { inputMode: "url" as const } : {})} value={value(f)} disabled={busy}
      onChange={(v) => { setValues((old) => ({ ...old, [f.id]: v })); if (error?.field === f.id) setError(undefined); }} onEnter={() => void save()}
      {...(f.hint ? { hint: f.hint } : {})} {...(f.placeholder ? { placeholder: f.placeholder } : {})} {...(error?.field === f.id ? { error: error.text } : {})} />)}
    {again ? null : <p className="t-desc">{offer.scope}</p>}
    {error && !known ? <p className="t-desc" role="alert">{error.text}</p> : null}
  </BasedInlineForm>;
}

const host = (v: SavedVault) => v.url && URL.canParse(v.url) ? new URL(v.url).host : undefined;

export function VaultsSection() {
  const view = useSecrets(), client = secretsClient();
  const [form, setForm] = useState<{ again?: SavedVault }>(), [leaving, setLeaving] = useState<SavedVault>(), [error, setError] = useState("");
  if (!view.available || view.manage && !view.vaults) return <Note testID="vaults-off">Connect a Based server that is up to date to use a password vault.</Note>;
  if (!view.manage) return <Note testID="vaults-off">Sign in to your Based account on this device to use a password vault.</Note>;
  const vaults = view.vaults ?? [], close = () => setForm(undefined);
  const from = (v: SavedVault) => view.saved.filter((s) => s.from?.vault === v.label), gone = leaving ? from(leaving).map((s) => `“${s.label}”`) : [];
  return <Lines gap={3} testID="vaults">
    {vaults.length ? <Group>{vaults.map((v) => form?.again?.id === v.id ? <VaultForm key={v.id} again={v} onClose={close} /> : <Row key={v.id} label={v.label}
      hint={<>{[v.account, host(v)].filter(Boolean).join(" · ") || (v.signIn ? "" : "Connected")}{v.signIn && !v.account && !v.url ? null : <br />}{v.signIn ? <span role="status">No longer signed in. Agents can’t use what comes from here.</span> : from(v).length ? `${from(v).length} ${from(v).length === 1 ? "sign-in" : "sign-ins"} for agents` : "Nothing chosen for agents yet"}</>}>
      {v.signIn ? <BasedButton label="Sign in again…" ariaLabel={`Sign in to ${v.label} again`} onClick={() => setForm({ again: v })} /> : null}
      <BasedMenu label="Manage" ariaLabel={`Manage ${v.label}`} align="end" items={[
        { label: "Sign in again…", description: "After a new password, token or API key", onSelect: () => setForm({ again: v }) },
        {}, { label: "Disconnect…", danger: true, onSelect: () => setLeaving(v) },
      ]} />
    </Row>)}</Group> : form ? null : <Note>No vault connected. Works with Vaultwarden, Bitwarden, 1Password, HashiCorp Vault, OpenBao and Infisical.</Note>}
    {error ? <p className="t-desc" role="alert">{error}</p> : null}
    {form && !form.again ? <VaultForm onClose={close} /> : <span><BasedButton label="Connect vault…" onClick={() => setForm({})} /></span>}
    <BasedConfirm open={!!leaving} onClose={() => setLeaving(undefined)} title={`Disconnect “${leaving?.label ?? ""}”?`} actionLabel="Disconnect"
      description={`${gone.length ? `Agents also lose ${gone.length === 1 ? "the sign-in" : "the sign-ins"} from it: ${gone.join(", ")}. ` : ""}Nothing changes in the vault itself.`}
      onConfirm={() => { setError(""); return client.disconnectVault(leaving!.id).catch((e: unknown) => setError(e instanceof Error ? e.message : "That didn’t work. Try again.")); }} />
  </Lines>;
}
