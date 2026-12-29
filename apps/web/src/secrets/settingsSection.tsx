// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Connections → „Passwords and keys“: was Agenten benutzen dürfen, ohne es zu kennen. Hier stehen auch
// Bitten von Agenten, die ohne Chat laufen.
import { useEffect, useState } from "react";
import { secretPlace, type SavedSecret } from "@based/brain/secrets";
import { BasedButton, BasedConfirm, BasedMenu } from "@based/ui/astryx";
import { registerSettingsSection } from "../screens/settings/registry.js";
import { Group, Lines, Note, Row } from "../screens/settings/parts.js";
import { secretsClient } from "./client.js";
import { SecretAskCard, SecretForm, useSecrets } from "./SecretForm.js";
import { VaultsSection } from "./VaultForm.js";
import "../chat/chat.css";

const KIND = { key: "SSH key", password: "Password", token: "Key or token" } as const;
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function SecretsSection() {
  const view = useSecrets(), client = secretsClient();
  const [form, setForm] = useState<{ replace?: SavedSecret }>(), [removing, setRemoving] = useState<SavedSecret>(), [error, setError] = useState("");
  useEffect(() => { void client.refresh(); }, [client]);
  const act = (job: Promise<unknown>) => { setError(""); return job.then(() => undefined, (e: unknown) => setError(e instanceof Error ? e.message : "That didn’t work. Try again.")); };
  if (!view.available) return <Note testID="secrets-off">Connect a Based server that is up to date to save passwords and keys for agents.</Note>;
  if (!view.manage) return <Note testID="secrets-off">Sign in to your Based account on this device to use saved passwords and keys.</Note>;
  const close = () => setForm(undefined);
  const editor = (replace?: SavedSecret) => <SecretForm key={replace?.id ?? "new"} replace={replace} onClose={close} onSaved={close} />;
  return <Lines gap={3} testID="secrets">
    {view.asks.map((a) => <SecretAskCard key={a.id} ask={a} more={false} />)}
    {view.saved.length ? <Group>{view.saved.map((s) => form?.replace?.id === s.id ? editor(s) : <Row key={s.id} label={s.label}
      hint={<>{secretPlace(s)} · {KIND[s.kind]} · {s.free ? "Works without asking" : "Asks before changes"}<br />{s.from ? `From ${s.from.vault}: ${s.from.item} · ` : null}{s.usedAt ? `Last used ${day(s.usedAt)}` : `Saved ${day(s.savedAt)}, not used yet`}{s.fingerprint ? <> · Server <span data-selectable="" className="secret-place">{s.fingerprint}</span></> : null}</>}>
      <BasedMenu label="Manage" ariaLabel={`Manage ${s.label}`} align="end" items={[
        { label: "Replace…", description: s.from ? "Choose another entry, or enter it" : "Enter a new key or password", onSelect: () => setForm({ replace: s }) },
        s.free ? { label: "Ask before changes", onSelect: () => void act(client.setFree(s.id, false)) }
          : { label: "Use without asking", description: s.via === "ssh" ? "Agents run any command there without your approval" : "Agents change things there without your approval", onSelect: () => void act(client.setFree(s.id, true)) },
        {}, { label: "Remove…", danger: true, onSelect: () => setRemoving(s) },
      ]} />
    </Row>)}</Group> : form || view.asks.length ? null : <Note>Nothing saved yet. An agent asks in the chat when it needs something, or you add it here.</Note>}
    {error ? <p className="t-desc" role="alert">{error}</p> : null}
    {form && !form.replace ? editor() : <span><BasedButton label="Add password or key…" onClick={() => setForm({})} /></span>}
    <BasedConfirm open={!!removing} onClose={() => setRemoving(undefined)} title={`Remove “${removing?.label ?? ""}”?`} actionLabel="Remove"
      description={`Agents can no longer sign in to ${removing ? secretPlace(removing) : ""}. The key or password itself stays valid there; revoke it there too if it may have leaked.`}
      onConfirm={() => act(client.remove(removing!.id))} />
  </Lines>;
}

registerSettingsSection({ id: "secrets", page: "connections", title: "Passwords and keys", description: "Agents can use these, but the AI never sees them.", order: 20, component: SecretsSection, ai: true,
  aiKeywords: ["SSH", "SSH key", "Password", "Token", "API key", "Secret", "Credentials"] });
registerSettingsSection({ id: "vaults", page: "connections", title: "Password vaults", description: "Pick single entries for agents. They never see the vault, not even the names in it.", order: 21, component: VaultsSection, ai: true,
  aiKeywords: ["Vault", "Vaultwarden", "Bitwarden", "1Password", "HashiCorp Vault", "OpenBao", "Infisical", "Password manager"] });
