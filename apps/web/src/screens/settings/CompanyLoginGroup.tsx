// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Firmen-Login einrichten, in Settings → Sync & server (24.12.2026). Nur der Besitzer. Zuerst die Rückkehradresse zum
// Eintragen beim Anbieter, dann dessen Angaben; der Server prüft den Anbieter, bevor er speichert. docs/server.md.
import { BasedButton, BasedCheck, BasedDialog, BasedField, BasedMenu } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSecondFactor } from "../../components/SecondFactor.js";
import { companySetup, removeCompanySetup, saveCompanySetup, type CompanySetup } from "../../shell/companySignIn.js";
import { copyText } from "../../shell/copyText.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { Row, Snippet } from "./parts.js";

const EMPTY = { issuer: "", clientID: "", label: "", domains: "", days: "30", autoJoin: false };

export function CompanyLoginGroup({ server, onChanged }: { server: SyncConfig; onChanged: () => void }) {
  const [setup, setSetup] = useState<CompanySetup>();
  const [step, setStep] = useState<"edit" | "remove">();
  const [form, setForm] = useState(EMPTY);
  const [secret, setSecret] = useState("");
  const [current, setCurrent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const second = useSecondFactor();

  const latest = useRef(server);
  latest.current = server;
  const load = useCallback(async () => { setSetup(await companySetup(latest.current).catch(() => undefined)); }, [server.url, server.token]);
  useEffect(() => { void load(); }, [load]);
  if (!setup) return null;
  const c = setup.config;

  const open = (next: "edit" | "remove") => {
    setForm(c ? { issuer: c.issuer, clientID: c.clientID, label: c.label, domains: c.domains.join(", "), days: String(c.sessionDays), autoJoin: c.autoJoin } : EMPTY);
    setSecret(""); setCurrent(""); setError(""); setCopied(false);
    second.reset();
    setStep(next);
  };
  const close = () => { if (!busy) setStep(undefined); };
  const set = <K extends keyof typeof EMPTY>(key: K) => (value: (typeof EMPTY)[K]) => { setForm((f) => ({ ...f, [key]: value })); setError(""); };
  const submit = async () => {
    if (busy || !current || second.missing) return;
    setBusy(true);
    setError("");
    try {
      if (step === "remove") await removeCompanySetup(server, current, second.value);
      else setSetup(await saveCompanySetup(server, {
        issuer: form.issuer, clientID: form.clientID, label: form.label, autoJoin: form.autoJoin, sessionDays: Number(form.days),
        domains: form.domains.split(/[\s,;]+/).filter(Boolean),
      }, secret, current, second.value));
      setStep(undefined);
      await load();
      onChanged();
    } catch (e) { setError(second.explain(e, "Could not save the company sign-in.")); } finally { setBusy(false); }
  };
  const password = <>
    <BasedField label="Your Based password" type="password" autoComplete="current-password" autoFocus={step === "remove"} value={current} onChange={setCurrent} disabled={busy} onEnter={() => void submit()} />
    {second.field({ disabled: busy, onEnter: () => void submit() })}
    {error ? <p role="alert" className="dialog-error">{error}</p> : null}
  </>;

  return <>
    <Row label="Company sign-in" hint={c
      ? `${c.label} · ${c.autoJoin ? `people with ${c.domains.map((d) => "@" + d).join(", ")} join as members` : "by invitation only"} · sign in again after ${c.sessionDays} ${c.sessionDays === 1 ? "day" : "days"}`
      : "Let people sign in with Microsoft Entra ID, Google Workspace, Okta or another OpenID Connect login."}>
      <span data-testid="company-login">{c
        ? <BasedMenu label="Manage" align="end" items={[{ label: "Edit…", onSelect: () => open("edit") }, {}, { label: "Remove…", danger: true, onSelect: () => open("remove") }]} />
        : <BasedButton label="Set up…" onClick={() => open("edit")} />}</span>
    </Row>
    {step === "edit" ? (
      <BasedDialog open form busy={busy} onClose={close} onSubmit={() => void submit()} title="Company sign-in" testID="company-dialog" width={520}
        subtitle="First register Based as a web app in your company's admin console, with this redirect address."
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
          <BasedButton label="Save" variant="primary" busy={busy} disabled={!form.issuer.trim() || !form.clientID.trim() || !current || second.missing} onClick={() => void submit()} keys="Mod+Enter" />
        </>}>
        <Snippet testID="company-redirect">{setup.redirectURI}</Snippet>
        <span><BasedButton label={copied ? "Copied" : "Copy address"} onClick={() => void copyText(setup.redirectURI).then(setCopied)} /></span>
        <BasedField label="Issuer address" type="url" autoComplete="off" autoFocus value={form.issuer} onChange={set("issuer")} disabled={busy} placeholder="https://login.microsoftonline.com/your-tenant-id/v2.0" hint="For Google Workspace: https://accounts.google.com" />
        <BasedField label="Client ID" autoComplete="off" value={form.clientID} onChange={set("clientID")} disabled={busy} />
        <BasedField label="Client secret" type="password" autoComplete="off" value={secret} onChange={setSecret} disabled={busy} {...(c?.hasSecret ? { placeholder: "Saved. Leave empty to keep it" } : {})} hint="Stored encrypted on your server. No device gets it." />
        <BasedField label="Name on the button" autoComplete="off" value={form.label} onChange={set("label")} disabled={busy} placeholder="your company" />
        <BasedField label="Company email domains" autoComplete="off" value={form.domains} onChange={set("domains")} disabled={busy} placeholder="example.com" />
        <BasedCheck label="People with these addresses can join on their own" description="They join as members and see only pages you share with them. Off: only with an invitation." checked={form.autoJoin} onChange={set("autoJoin")} disabled={busy} />
        <BasedField label="Sign in again after (days)" inputMode="numeric" autoComplete="off" value={form.days} onChange={set("days")} disabled={busy} hint="For people without a password here. Someone who leaves the company loses access after this time at the latest." />
        {password}
      </BasedDialog>
    ) : null}
    {step === "remove" ? (
      <BasedDialog open form busy={busy} onClose={close} onSubmit={() => void submit()} title="Remove the company sign-in?" testID="company-dialog"
        subtitle="People who have no password here are signed out on all devices. You can give them one with a reset code. Pages and changes stay."
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
          <BasedButton label="Remove" variant="danger" busy={busy} disabled={!current || second.missing} onClick={() => void submit()} keys="Mod+Enter" />
        </>}>
        {password}
      </BasedDialog>
    ) : null}
  </>;
}
