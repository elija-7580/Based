// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Jemanden entfernen oder die Rolle ändern (28.12.2026): Based zeigt dabei, was diese Person anderen gegeben hat und sonst
// weiter gälte, also Konten, die mit ihrem Code beigetreten sind, und Rechte an Seiten. Beenden ist angeboten, nicht vorgewählt.
import { BasedButton, BasedCheck, BasedDialog } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { memberGiven, ROLE_LABEL, type EndGiven, type Given, type Member } from "../../shell/members.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { Lines, Note } from "./parts.js";

const RIGHT: Record<string, string> = { view: "can view", comment: "can comment", edit: "can edit", full: "full access" };
const right = (role: string) => RIGHT[role] ?? role;
/** So viele Rechte stehen einzeln da, der Rest als Zahl. */
const LISTED = 6;

/** Eine Zeile je Recht: wer, welche Seite, was, und was nach dem Beenden davon bleibt. */
export const accessLine = (a: Given["access"][number]) => `${a.login ?? a.person} · ${a.page || "Untitled"} · ${right(a.role)}${a.from ? `, back to ${right(a.from)}` : ""}`;

export interface EndMemberProps {
  server: SyncConfig;
  member: Member;
  title: string;
  description: string;
  action: string;
  danger: boolean;
  busy: boolean;
  /** Eigene Adresse eines Admins: das eigene Konto lässt sich hier nicht mit entfernen, Admins nur vom Besitzer. */
  self?: string | undefined;
  onClose: () => void;
  onConfirm: (end: EndGiven | undefined) => void;
}

export function EndMember({ server, member, title, description, action, danger, busy, self, onClose, onConfirm }: EndMemberProps) {
  const [given, setGiven] = useState<Given | "unknown">();
  const [error, setError] = useState("");
  const [accounts, setAccounts] = useState<string[]>([]);
  const [access, setAccess] = useState(false);
  const [tries, setTries] = useState(0);
  const latest = useRef(server);
  latest.current = server;
  useEffect(() => {
    let live = true;
    setError("");
    memberGiven(latest.current, member.id).then((g) => { if (live) setGiven(g ?? "unknown"); }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : "Could not check what this person gave others."); });
    return () => { live = false; };
  }, [member.id, tries]);
  const found = given === "unknown" ? undefined : given;
  const may = (a: Given["accounts"][number]) => !self || (a.login !== self && a.role !== "admin");
  const confirm = () => { if (!busy && given) onConfirm(accounts.length || access ? { accounts, access } : undefined); };
  return (
    <BasedDialog open form busy={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={confirm} title={title} subtitle={description} testID="end-member"
      actions={<>
        <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={onClose} />
        {error ? <BasedButton label="Try again" onClick={() => setTries((n) => n + 1)} /> : null}
        <BasedButton label={action} variant={danger ? "danger" : "primary"} busy={busy} disabled={!given} onClick={confirm} keys="Mod+Enter" />
      </>}>
      {!given && !error ? <Note>Checking what {member.name} gave others…</Note> : null}
      {found?.accounts.length ? <Lines gap={1} testID="given-accounts">
        <Note>{found.accounts.length === 1 ? "This person" : "These people"} joined or set their password with a code from {member.name}, and {found.accounts.length === 1 ? "keeps" : "keep"} access unless you remove them too.</Note>
        {found.accounts.map((a) => may(a)
          ? <BasedCheck key={a.id} label={`Also remove ${a.name}`} description={`${a.login} · ${ROLE_LABEL[a.role] ?? a.role}`} checked={accounts.includes(a.id)} disabled={busy}
              onChange={(on) => setAccounts((l) => (on ? [...l, a.id] : l.filter((x) => x !== a.id)))} />
          : <Note key={a.id}>{a.login}{a.login === self ? " · you" : " · admin, only the owner can remove them"}</Note>)}
      </Lines> : null}
      {found?.access.length ? <Lines gap={1} testID="given-access">
        <BasedCheck label={`End the page access ${member.name} gave (${found.access.length})`} description="Otherwise it stays as it is." checked={access} onChange={setAccess} disabled={busy} />
        {found.access.slice(0, LISTED).map((a, i) => <Note key={i}>{accessLine(a)}</Note>)}
        {found.access.length > LISTED ? <Note>and {found.access.length - LISTED} more</Note> : null}
      </Lines> : null}
      {found && !found.accounts.length && !found.access.length ? <Note testID="given-none">{member.name} gave no one else access.</Note> : null}
      {error ? <p role="alert" className="dialog-error">{error}</p> : null}
    </BasedDialog>
  );
}
