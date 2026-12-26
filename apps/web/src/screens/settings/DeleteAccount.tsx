// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Eigenes Konto löschen (26.12.2026). Der App Store verlangt das in der App selbst (Regel 5.1.1(v)). Ein Baustein für
// alle Rollen: Besitzer und Admin (AccountGroup.tsx), Mitglieder (MemberAccount.tsx). Seiten bleiben am Server.
import { BasedButton, BasedDialog, BasedField } from "@based/ui/astryx";
import { useState } from "react";
import { useSecondFactor } from "../../components/SecondFactor.js";
import { deleteAccount } from "../../shell/account.js";
import { deleteOwnAccount } from "../../shell/members.js";
import type { SyncConfig } from "../../worker/protocol.js";

export type DeleteAccountRole = "owner" | "admin" | "member";

const WHAT: Record<DeleteAccountRole, string> = {
  owner: "Removes your sign-in from this server and signs out every device that uses it. Pages, members and paired devices stay, and the server token works from anywhere again.",
  admin: "Removes your account from this server and signs you out everywhere. Links and invitations you made stop working. Pages stay in the workspace.",
  member: "Removes your account from this server and signs you out everywhere. You lose access to the pages shared with you. Pages stay in the workspace.",
};

/** `companyOnly`: es gibt hier kein Passwort; die Person tippt stattdessen ihre Adresse. */
export function DeleteAccount({ server, login, role, companyOnly = false, onClose, onDeleted }: {
  server: SyncConfig; login: string; role: DeleteAccountRole; companyOnly?: boolean; onClose: () => void; onDeleted: () => void;
}) {
  const second = useSecondFactor();
  const [proof, setProof] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = (companyOnly ? proof.trim().toLowerCase() === login.toLowerCase() : proof !== "") && !second.missing;
  const close = () => { if (!busy) onClose(); };
  const submit = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError("");
    try {
      if (role === "owner") await deleteAccount(server, proof, second.value);
      else await deleteOwnAccount(server, companyOnly ? { confirm: proof.trim() } : { current: proof }, second.value);
    } catch (e) {
      setError(second.explain(e, "Could not delete the account."));
      setBusy(false);
      return;
    }
    onDeleted();
  };
  return (
    <BasedDialog open form busy={busy} onClose={close} onSubmit={() => void submit()} title="Delete your account?" subtitle={`${WHAT[role]} This cannot be undone.`} testID="delete-account"
      actions={<>
        <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
        <BasedButton label="Delete account" variant="danger" busy={busy} disabled={!ready} onClick={() => void submit()} keys="Mod+Enter" />
      </>}>
      {companyOnly
        ? <BasedField label="Your email address" type="email" inputMode="email" autoComplete="off" autoFocus value={proof} onChange={setProof} disabled={busy} hint={`Type ${login} to confirm.`} onEnter={() => void submit()} />
        : <BasedField label="Password" type="password" autoComplete="current-password" autoFocus value={proof} onChange={setProof} disabled={busy} onEnter={() => void submit()} />}
      {second.field({ disabled: busy, onEnter: () => void submit() })}
      {error ? <p role="alert" className="dialog-error">{error}</p> : null}
    </BasedDialog>
  );
}
