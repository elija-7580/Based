// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Mitglieder in Settings → Sync & server (24.12.2026): weitere Konten am eigenen Server einladen, Rolle ändern,
// Passwort zurücksetzen, entfernen. Der Server verschickt keine Mail: Einladung und Zurücksetzen zeigen einen
// Einmal-Code, den man selbst weitergibt. Server: apps/server/src/members.ts.
import { BasedButton, BasedConfirm, BasedDialog, BasedField, BasedMenu, BasedPicker } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import { copyText } from "../../shell/copyText.js";
import { codeMessage, inviteMember, listMembers, removeMember, resetMemberPassword, revokeInvite, ROLE_HINT, ROLE_LABEL, setMemberRole, type EndGiven, type Member, type MemberInvite, type MemberList, type MemberRole } from "../../shell/members.js";
import { dueDay, removeMemberTwoFactor } from "../../shell/twoFactor.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { EndMember } from "./EndMember.js";
import { RequireTwoFactor } from "./RequireTwoFactor.js";
import { Lines, Note, Row, Snippet } from "./parts.js";
import { CopyFailed } from "./SignInSecurity.js";

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Zweite Zeile eines Mitglieds: Adresse, Rolle, und was es gerade erreicht. */
export function memberLine(m: Member, self = false, now = Date.now()): string {
  const access = m.role === "admin" ? "" : m.pages ? ` · ${plural(m.pages, "page", "pages")} shared` : " · nothing shared yet";
  const devices = m.signedIn ? ` · signed in on ${plural(m.signedIn, "device", "devices")}` : " · not signed in";
  const how = m.companyOnly ? " · company sign-in" : m.twoFactor ? " · two-step sign-in"
    : m.twoFactorDue ? (m.twoFactorDue > now ? ` · has until ${dueDay(m.twoFactorDue)} to set up two-step sign-in` : " · sets up two-step sign-in at the next sign-in") : "";
  return `${m.login} · ${ROLE_LABEL[m.role]}${self ? " · you" : ""}${access}${devices}${how}${m.codeBy ? ` · code from ${m.codeBy}` : ""}`;
}

/** „expires in 6 days“, „expires today“. */
export function expiryLine(expiresAt: number, now = Date.now()): string {
  const days = Math.floor((expiresAt - now) / 86_400_000);
  return days >= 1 ? `expires in ${plural(days, "day", "days")}` : "expires today";
}

type Ask = { kind: "role"; member: Member; role: MemberRole } | { kind: "remove"; member: Member } | { kind: "reset"; member: Member } | { kind: "two-factor"; member: Member } | { kind: "withdraw"; invite: MemberInvite };

export interface MembersGroupProps {
  server: SyncConfig;
  /** Adresse des angemeldeten Admins: die eigene Zeile hat kein Menü (der Server lehnt es ohnehin ab). */
  self?: string | undefined;
  /** Zählt hoch, wenn sich am eigenen Konto etwas geändert hat (zweiter Faktor an oder aus). */
  accountRevision?: number;
  /** Zweiter Faktor für alle ist jetzt Pflicht oder wieder freiwillig. */
  onRulesChanged?: () => void;
}

export function MembersGroup({ server, self, accountRevision = 0, onRulesChanged }: MembersGroupProps) {
  const [list, setList] = useState<MemberList>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [login, setLogin] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<MemberRole>("member");
  const [formError, setFormError] = useState("");
  const [ask, setAsk] = useState<Ask>();
  const [code, setCode] = useState<{ text: string; kind: "invite" | "reset"; login: string }>();
  const [copied, setCopied] = useState<boolean>();

  const latest = useRef(server);
  latest.current = server;
  const asked = useRef(0);
  const [loads, setLoads] = useState(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const next = await listMembers(latest.current);
      if (mine !== asked.current) return;
      setList(next);
      setLoads((n) => n + 1);
      setError("");
    } catch (e) { if (mine === asked.current) setError(message(e, "Could not load members.")); }
  }, [server.url, server.token]);
  useEffect(() => { void load(); }, [load]);

  const showCode = (text: string, kind: "invite" | "reset", to: string) => { setCopied(undefined); setCode({ text, kind, login: to }); };
  const invite = async () => {
    if (busy) return;
    setBusy(true);
    setFormError("");
    try {
      const made = await inviteMember(server, login, role, name);
      setInviting(false);
      showCode(made.code, "invite", login.trim().toLowerCase());
      await load();
    } catch (e) { setFormError(message(e, "Could not create the invitation.")); } finally { setBusy(false); }
  };
  const confirm = async (end?: EndGiven) => {
    if (!ask || busy) return;
    setBusy(true);
    setError("");
    try {
      if (ask.kind === "role") await setMemberRole(server, ask.member.id, ask.role, end);
      else if (ask.kind === "remove") await removeMember(server, ask.member.id, end);
      else if (ask.kind === "two-factor") await removeMemberTwoFactor(server, ask.member.id);
      else if (ask.kind === "withdraw") await revokeInvite(server, ask.invite.id);
      else showCode((await resetMemberPassword(server, ask.member.id)).code, "reset", ask.member.login);
      await load();
    } catch (e) {
      // Vielleicht hat es jemand anders inzwischen geändert: erst neu laden, dann sagen, was war.
      await load();
      setError(message(e, "Could not save the change."));
    } finally { setBusy(false); setAsk(undefined); }
  };

  // Admins verwaltet nur der Besitzer (der Server lehnt es sonst ab).
  const mayAdmins = !self;
  // Ältere Server und Geräte ohne Verwaltung: nichts zeigen.
  if (!list) return error ? <p role="alert" className="dialog-error">{error}</p> : null;
  const text = ask?.kind === "role" ? {
    title: ask.role === "admin" ? `Make ${ask.member.name} an admin?` : `Make ${ask.member.name} a member?`,
    description: (ask.role === "admin"
      ? "Admins see and change everything in this workspace, including mail and agents, and manage members. Through agents they can also run commands on your server, so choose only people you trust with it."
      : "Members see only the pages you share with them. Pages shared before are not restored automatically.") + ` ${ask.member.login} is signed out on all devices and signs in again. Links and invitations they created stop working.`,
    action: ask.role === "admin" ? "Make admin" : "Make member", danger: false,
  } : ask?.kind === "remove" ? {
    title: `Remove ${ask.member.name}?`, description: `${ask.member.login} loses access on all devices${ask.member.role === "member" ? ", and pages shared with them are no longer shared" : ""}. Links and invitations they created stop working. Pages and changes they made stay.`, action: "Remove", danger: true,
  } : ask?.kind === "reset" ? {
    title: `Reset the password of ${ask.member.name}?`, description: `You get a code to pass on to ${ask.member.login}. With it they choose a new password. Their current password works until then.`, action: "Create code", danger: false,
  } : ask?.kind === "two-factor" ? {
    title: `Turn off two-step sign-in for ${ask.member.name}?`, description: `Do this only if ${ask.member.login} lost their phone and their recovery codes, and you are sure it is them. After that their password alone is enough, until they turn it on again.`, action: "Turn off", danger: true,
  } : ask?.kind === "withdraw" ? {
    title: "Withdraw this code?", description: `The code for ${ask.invite.login} stops working.`, action: "Withdraw", danger: true,
  } : undefined;

  return <>
    <Row label="Members" hint="People with their own sign-in on this server. Admins work in the whole workspace like you. Members see only the pages you share with them.">
      <span data-testid="members-invite"><BasedButton label="Invite…" onClick={() => { setLogin(""); setName(""); setRole("member"); setFormError(""); setInviting(true); }} /></span>
    </Row>
    <Lines gap={2} testID="members-list">
      {list.owner ? <Row label={list.owner.login} hint="Owner" /> : null}
      {list.members.map((m) => {
        const mine = !!self && m.login === self;
        return <Row key={m.id} label={m.name} hint={memberLine(m, mine)}>
          {mine || (m.role === "admin" && !mayAdmins) ? null : <BasedMenu label="Manage" align="end" items={[
            ...(!mayAdmins ? [] : [m.role === "admin" ? { label: "Make member…", description: ROLE_HINT.member, onSelect: () => setAsk({ kind: "role", member: m, role: "member" }) }
              : { label: "Make admin…", description: ROLE_HINT.admin, onSelect: () => setAsk({ kind: "role", member: m, role: "admin" }) }]),
            { label: "Reset password…", onSelect: () => setAsk({ kind: "reset", member: m }) },
            ...(mayAdmins && m.twoFactor ? [{ label: "Turn off two-step sign-in…", description: "If they lost their phone", onSelect: () => setAsk({ kind: "two-factor", member: m }) }] : []),
            {},
            { label: "Remove…", danger: true, onSelect: () => setAsk({ kind: "remove", member: m }) },
          ]} />}
        </Row>;
      })}
      {list.invites.map((c) => <Row key={c.id} label={c.login} hint={`${c.kind === "invite" ? `Invited as ${ROLE_LABEL[c.role].toLowerCase()}` : "Password reset"} · code ${expiryLine(c.expiresAt)}`}>
        {c.role === "admin" && !mayAdmins ? null : <BasedButton label="Withdraw" ariaLabel={"Withdraw the code for " + c.login} variant="ghost" onClick={() => setAsk({ kind: "withdraw", invite: c })} />}
      </Row>)}
    </Lines>
    {!list.members.length && !list.invites.length ? <Note testID="members-empty">No one else yet. Sharing a single page with a guest still works from the Share menu of that page.</Note> : null}
    {error ? <p role="alert" className="dialog-error">{error}</p> : null}

    {inviting ? (
      <BasedDialog open form busy={busy} onClose={() => { if (!busy) setInviting(false); }} onSubmit={() => void invite()} title="Invite a member" testID="members-dialog"
        subtitle="Based sends no mail. You get a code to pass on; with it the person chooses their own password."
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setInviting(false)} />
          <BasedButton label="Create invitation" variant="primary" busy={busy} disabled={!login.trim()} onClick={() => void invite()} keys="Mod+Enter" />
        </>}>
        <BasedField label="Email" type="email" inputMode="email" autoComplete="off" autoFocus value={login} onChange={(v) => { setLogin(v); setFormError(""); }} disabled={busy} hint="Their sign-in name." />
        <BasedField label="Name" autoComplete="off" value={name} onChange={setName} disabled={busy} placeholder="Optional" />
        <BasedPicker label="Role" value={role} onChange={(id) => setRole(id === "admin" ? "admin" : "member")} testID="members-role"
          options={[{ id: "member", label: ROLE_LABEL.member, description: ROLE_HINT.member }, ...(mayAdmins ? [{ id: "admin", label: ROLE_LABEL.admin, description: ROLE_HINT.admin }] : [])]} />
        {formError ? <p role="alert" className="dialog-error">{formError}</p> : null}
      </BasedDialog>
    ) : null}

    {code ? (
      // Den Code gibt es nur jetzt: der Dialog schließt allein über „Done“.
      <BasedDialog open form required onClose={() => setCode(undefined)} title={code.kind === "invite" ? "Pass on this invitation" : "Pass on this reset code"} testID="members-code"
        subtitle={`Send it to ${code.login} yourself, for example in a message. The code works once, for 7 days, and is shown only now.`}
        actions={<>
          <BasedButton label={copied ? "Copied" : "Copy"} onClick={() => void copyText(codeMessage(server.url, code.login, code.text, code.kind)).then(setCopied)} />
          <BasedButton label="Done" variant="primary" onClick={() => setCode(undefined)} />
        </>}>
        <Snippet testID="members-code-text">{codeMessage(server.url, code.login, code.text, code.kind)}</Snippet>
        {copied === false ? <CopyFailed what="message" /> : null}
      </BasedDialog>
    ) : null}

    <RequireTwoFactor server={server} revision={`${loads}/${accountRevision}`} onChanged={() => { onRulesChanged?.(); void load(); }} />

    {text && (ask?.kind === "remove" || ask?.kind === "role") ? (
      <EndMember key={ask.member.id} server={server} member={ask.member} self={self} {...text} busy={busy} onClose={() => setAsk(undefined)} onConfirm={(end) => void confirm(end)} />
    ) : null}
    <BasedConfirm open={!!text && ask?.kind !== "remove" && ask?.kind !== "role"} title={text?.title ?? ""} description={text?.description ?? ""} actionLabel={text?.action ?? ""} danger={text?.danger ?? false} busy={busy}
      onClose={() => { if (!busy) setAsk(undefined); }} onConfirm={() => void confirm()} />
  </>;
}
