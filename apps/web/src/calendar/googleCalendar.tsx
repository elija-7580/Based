// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Google Calendar“ verbinden (Abnahme 22.12.2026, Elijá: Kalender Google am wichtigsten, Anmeldungen übergreifend).
// Es gibt keine zweite Google-Anmeldung: der Kalender hängt an der, die der Based-Server für Gmail schon hat.
//   – Besteht sie, fragt Google genau einmal neu („Sign in with Google“): dieselbe Anmeldung, jetzt auch mit Kalender.
//     Mail, Kontakte und Werkzeuge bleiben, wie sie sind (`keep`), und es entsteht kein zweites Konto.
//   – Besteht keine, steht hier das Gmail-Formular mit vorgewähltem Kalender; das sagt es auch so.
// Tokens und Client-Secret bleiben am Server (mail/googleSignIn.ts reicht nur den Code weiter).
import type { MailAccount } from "@based/brain/mail";
import { BasedButton, BasedPicker } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AddMailConnection } from "../mail/AddMailConnection.js";
import { gmailRequest } from "../mail/gmail.js";
import { googleServerSignIn } from "../mail/googleSignIn.js";
import { mailStore, serverAccess } from "../mail/store.js";
import { caldavStore } from "./caldav.js";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Die Google-Anmeldung eines Postfachs erneut bestätigen, mit Kalender; alles andere daran bleibt. Auch für
 * „Sign in again“, wenn Google die Zustimmung zurückgenommen hat. Im Browser aus einem Klick aufrufen.
 */
export async function addGoogleCalendar(mailbox: string, signal: AbortSignal = new AbortController().signal): Promise<MailAccount | undefined> {
  const server = caldavStore().getState().server ?? (await serverAccess());
  if (!server) throw new Error("Connect your Based server first, then sign in again.");
  const account = await googleServerSignIn(server, { accountID: mailbox, includeCalendar: true, keep: true }, signal);
  if (!account || signal.aborted) return undefined;
  if (account.id !== mailbox) throw new Error("Google returned a different account. Select the original account and try again.");
  void mailStore().refresh();
  await caldavStore().load(true);
  if (signal.aborted) return undefined;
  const state = caldavStore().getState();
  const linked = state.accounts.find(a => a.auth === "google" && a.mailbox === mailbox);
  if (state.server?.url !== server.url || state.server.token !== server.token || state.unread ||
      !linked) {
    throw new Error("Calendar access was not confirmed for this Google account. Check the calendar permission and try again.");
  }
  const problem = state.problems.find(p => p.account === linked.id);
  if (problem || state.failed || !state.read) {
    throw new Error(problem?.pending ? "Google sign-in complete. Calendars are still loading. Check Connections for progress."
      : "Google sign-in complete, but calendars could not be read. Choose Check again in Connections.");
  }
  return account;
}

/** A failed event query for another account does not invalidate the list of Google sign-ins. */
export function googleCalendarMissing(mailbox: string): boolean {
  const c = caldavStore().getState();
  return !!c.server && c.loaded && !c.unread && (!c.failed || c.accounts.length > 0) &&
    !c.accounts.some(a => a.auth === "google" && a.mailbox === mailbox);
}

export function GoogleCalendarForm({ mailbox, onDone, onCancel }: { mailbox?: string; onDone(message?: string): void; onCancel(): void }) {
  const mail = mailStore();
  const dav = caldavStore();
  const m = useSyncExternalStore(mail.subscribe, mail.getState);
  const c = useSyncExternalStore(dav.subscribe, dav.getState);
  useEffect(() => { void mail.init(); void dav.load(); }, [mail, dav]);
  // Google-Anmeldungen am Server, die den Kalender noch nicht haben.
  const open = m.accounts.filter(a => a.auth === "google" && (!mailbox || a.id === mailbox) && googleCalendarMissing(a.id));
  const [chosen, setChosen] = useState<string>();
  const [other, setOther] = useState(false);
  // undefined: wird geprüft; false: der Server kennt Google Calendar nicht (älter, oder Kalender abgeschaltet).
  const [able, setAble] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const active = useRef<AbortController | undefined>(undefined);
  const account = open.find((a) => a.id === chosen) ?? open[0];
  const ready = m.availability === "ready" && !m.error;
  const accountID = ready && !other ? account?.id : undefined;

  useEffect(() => {
    if (!accountID) return;
    const check = new AbortController();
    setAble(undefined);
    void (async () => {
      const server = await serverAccess();
      if (!server) throw new Error("Connect this device to your Based server.");
      const config = await gmailRequest<{ calendarAvailable?: boolean }>(server, "config", { accountID }, check.signal);
      if (!check.signal.aborted) setAble(config.calendarAvailable === true);
    })().catch((e: unknown) => { if (!check.signal.aborted) { setAble(false); setFailure(message(e)); } });
    return () => check.abort();
  }, [accountID]);
  useEffect(() => () => active.current?.abort(), []);

  if (m.availability === "loading" || (m.availability === "ready" && !m.error && !c.loaded)) return <p role="status" className="t-desc">Checking your Based server…</p>;
  if (busy) return (
    <div className="conn-form">
      <p className="t-desc" role="status">Finish signing in with Google. Leave Calendar allowed on Google’s page.</p>
      <BasedButton label="Cancel sign-in" variant="ghost" onClick={() => { active.current?.abort(); setBusy(false); }} />
    </div>
  );
  if (!other && ((mailbox && !accountID) || (c.server && (c.unread || m.error || (c.failed && !c.accounts.length))))) return (
    <div className="conn-form">
      <p role="alert" className="t-desc">Check your Google sign-in and calendar accounts before continuing.</p>
      <div className="conn-form-actions">
        <BasedButton label="Cancel" variant="ghost" onClick={onCancel} />
        <BasedButton label="Try again" onClick={() => { void mail.init(true); void dav.load(true); }} />
      </div>
    </div>
  );
  // Keine passende Anmeldung (oder kein Server): das Gmail-Formular, Kalender vorgewählt. Es prüft den Server selbst.
  if (!accountID || !account) return <AddMailConnection google calendar onDone={onDone} onCancel={open.length && other ? () => setOther(false) : onCancel} />;

  const signIn = () => {
    if (busy || !able) return;
    const stop = new AbortController();
    active.current = stop;
    setBusy(true); setFailure(undefined);
    addGoogleCalendar(account.id, stop.signal).then(
      (done) => {
        if (stop.signal.aborted) return;
        if (done) onDone(`Connected Google Calendar for ${done.email}.`);
        else setBusy(false);
      },
      (e: unknown) => { if (!stop.signal.aborted) { setBusy(false); setFailure(message(e)); } },
    );
  };
  return (
    <div className="conn-form" data-testid="google-calendar-form">
      <div className="conn-fields">
        <p className="t-desc">Your Based server is already signed in to Google as {account.email} for Gmail. Google asks you once more so the same sign-in also covers Calendar. Mail, contacts and tools stay as they are, and no second account is added.</p>
        {open.length > 1 ? <BasedPicker label="Google account" value={account.id} options={open.map((a) => ({ id: a.id, label: a.email }))} onChange={(id) => { setChosen(id); setFailure(undefined); }} /> : null}
        <p className="t-desc">Your calendars then show in Calendar and on Home, and you can add, change and delete events. Chat and agents do not use this connection; they reach Google Calendar through Google Workspace tools.</p>
        {able === false && !failure ? <p className="t-desc" role="alert">This Based server cannot connect Google Calendar yet. Update it, or check that calendars are turned on, and try again.</p> : null}
        {failure ? <p className="t-desc" role="alert">{failure}</p> : null}
        {!mailbox ? <div><BasedButton variant="ghost" label="Use another Google account" onClick={() => setOther(true)} /></div> : null}
      </div>
      <div className="conn-form-actions">
        <BasedButton label="Cancel" variant="ghost" onClick={onCancel} />
        <BasedButton label="Sign in with Google" variant="primary" disabled={!able} onClick={signIn} />
      </div>
    </div>
  );
}
