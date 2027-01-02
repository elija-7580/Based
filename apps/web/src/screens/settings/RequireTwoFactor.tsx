// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Settings → Sync & server → „Two-step sign-in for everyone“ (28.12.2026): Besitzer und Admins machen den zweiten Faktor
// für alle Konten zur Pflicht. Server: apps/server/src/two-factor-policy.ts.
import { BasedButton, BasedDialog, BasedField } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSecondFactor } from "../../components/SecondFactor.js";
import { dueDay, requireTwoFactor, twoFactorPolicy, type TwoFactorPolicy } from "../../shell/twoFactor.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { Note, Row } from "./parts.js";

const missingText = (n: number) => (n === 0 ? "" : n === 1 ? "One person hasn’t set it up yet." : `${n} people haven’t set it up yet.`);

/** `revision` wechselt, wenn sich die Mitglieder oder das eigene Konto geändert haben. */
export function RequireTwoFactor({ server, revision, onChanged }: { server: SyncConfig; revision: string; onChanged: () => void }) {
  const [now, setNow] = useState<TwoFactorPolicy>();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const second = useSecondFactor();
  const latest = useRef(server);
  latest.current = server;
  const load = useCallback(async () => {
    const next = await twoFactorPolicy(latest.current).catch(() => undefined);
    if (next) setNow(next);
    return next;
  }, []);
  useEffect(() => { void load(); }, [load, revision]);
  if (!now) return null;

  const on = !now.required;
  const start = async () => {
    // Vielleicht ist es am eigenen Konto inzwischen an oder aus: zuerst nachsehen.
    const fresh = await load() ?? now;
    if (!fresh.required && !fresh.ownEnabled) return;
    setPassword("");
    setError("");
    second.reset();
    setOpen(true);
  };
  const save = async () => {
    if (busy || !password || second.missing) return;
    setBusy(true);
    setError("");
    try {
      setNow(await requireTwoFactor(server, on, password, second.value));
      setOpen(false);
      onChanged();
    } catch (e) { setError(second.explain(e, "Could not save the setting.")); } finally { setBusy(false); }
  };
  const hint = now.required ? `Required${now.since ? ` since ${dueDay(now.since)}` : ""}${now.missing ? `. ${missingText(now.missing)}` : ""}`
    : now.ownEnabled ? "Optional"
    : "Turn it on for your own account first, under Based account.";
  return <>
    <Row label="Two-step sign-in for everyone" hint={<span data-testid="require-two-factor">{hint}</span>}>
      {now.required || now.ownEnabled ? <BasedButton label={now.required ? "Make optional…" : "Require…"} ariaLabel={now.required ? "Make two-step sign-in optional" : "Require two-step sign-in for everyone"} onClick={() => void start()} /> : null}
    </Row>
    {open ? (
      <BasedDialog open form busy={busy} onClose={() => { if (!busy) setOpen(false); }} onSubmit={() => void save()} testID="require-dialog"
        title={on ? "Require two-step sign-in?" : "Make two-step sign-in optional?"}
        subtitle={on ? `Everyone then needs a code from their phone too. After ${now.days} days, people without it are signed out until they set it up.`
          : "People who use it keep it and can turn it off themselves."}
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setOpen(false)} />
          <BasedButton label={on ? "Require" : "Make optional"} variant="primary" busy={busy} disabled={!password || second.missing} onClick={() => void save()} keys="Mod+Enter" />
        </>}>
        {on ? <Note>{missingText(now.missing)} Company sign-ins get their second step there. The owner is never locked out.</Note> : null}
        <BasedField label="Your password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(v) => { setPassword(v); setError(""); }} disabled={busy} onEnter={() => void save()} />
        {second.field({ disabled: busy, onEnter: () => void save() })}
        {error ? <p role="alert" className="dialog-error">{error}</p> : null}
      </BasedDialog>
    ) : null}
  </>;
}
