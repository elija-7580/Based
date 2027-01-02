// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton, BasedCheck, BasedField, BasedPicker } from "@based/ui/astryx";
import { withOperation } from "@based/brain/mail";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { copyText } from "../shell/copyText.js";
import { googleSetupPrompt, microsoftSetupPrompt, secretSetupPrompt } from "./setupPrompt.js";
import { SetupPrompt } from "./SetupPromptButton.js";
import { isTauri } from "../desktop.js";
import { serverAccess } from "../mail/store.js";
import { ConnectionForm } from "./builtin.js";
import { googleClientProblem, waitAtServer } from "./oauth.js";
import type { ConnectionItem, ConnectionOffer, ConnectionSource } from "./sources.js";

const providers = { google: "Google Contacts", icloud: "iCloud Contacts", microsoft: "Outlook Contacts", infomaniak: "Infomaniak Contacts", fastmail: "Fastmail Contacts", carddav: "Other contacts account" };
type Provider = keyof typeof providers;
/** Anbieter mit App-Passwort: wo man es anlegt. */
const passwords = {
  icloud: { provider: "Apple Account", url: "https://account.apple.com/" },
  infomaniak: { provider: "Infomaniak Manager", url: "https://manager.infomaniak.com/" },
  fastmail: { provider: "Fastmail", url: "https://app.fastmail.com/settings/security/apps" },
} as const;
type Server = NonNullable<Awaited<ReturnType<typeof serverAccess>>>;
interface Account {
  id: string; provider?: Provider; gmailAccountID?: string; name: string; user: string; enabled: boolean;
  book?: string; linked: number; error?: string; report?: { held?: unknown };
}
interface Book { id: string; name: string }
const source = "/contacts/v1/sources/";
const sync = "/contacts/v1/sync";

async function request<T>(server: Server, path: string, method = "GET", payload?: object): Promise<T> {
  const response = await fetch(server.url.replace(/\/+$/, "") + (method === "POST" ? withOperation(path) : path), { method,
    headers: { Authorization: "Bearer " + server.token, ...(payload ? { "Content-Type": "application/json" } : {}) },
    ...(payload ? { body: JSON.stringify(payload) } : {}), redirect: "error", cache: "no-store" });
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string };
    throw Object.assign(new Error(response.status === 404 ? "Update your Based server to connect this address book." : data.error || "Could not connect. Try again."), { status: response.status });
  }
  return await response.json() as T;
}

/** Kennt der Server schon einen Client für diesen Anbieter (bei Google derselbe wie für Gmail)? */
export async function sharedClient(server: Pick<Server, "url" | "token">, provider: "google" | "microsoft", fetcher: typeof fetch = (...a) => fetch(...a)): Promise<boolean> {
  const response = await fetcher(server.url.replace(/\/+$/, "") + source + provider + "/client",
    { headers: { Authorization: "Bearer " + server.token }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error("Could not check sign-in on your Based server.");
  return ((await response.json()) as { configured?: unknown }).configured === true;
}

/** Seite von Microsoft, auf der man den Code eingibt; eine andere Adresse öffnet Based nicht. */
export function microsoftPage(url: string): string {
  const u = URL.canParse(url) ? new URL(url) : undefined;
  if (!u || u.protocol !== "https:" || !/(?:^|\.)(?:microsoft\.com|microsoftonline\.com|live\.com)$/.test(u.hostname)) throw new Error("Invalid Microsoft sign-in address.");
  return u.href;
}

interface DeviceCode { state: string; code: string; url: string; intervalMs: number; expiresMs: number }

async function openPage(url: string) {
  if (isTauri()) await (await import("@tauri-apps/plugin-opener")).openUrl(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

function ContactForm({ provider, first, onDone, onCancel }: {
  provider: Provider; /** Es ist das erste Adressbuch: dann läuft der Abgleich gleich los. */ first: boolean; onDone(message?: string): void; onCancel(): void;
}) {
  const google = provider === "google", microsoft = provider === "microsoft", carddav = provider === "carddav";
  const [address, setAddress] = useState("");
  const [device, setDevice] = useState<DeviceCode>();
  const [choice, setChoice] = useState<boolean>();
  const start = choice ?? first;
  const [copied, setCopied] = useState(false);
  const [server, setServer] = useState<Server>();
  const [user, setUser] = useState("");
  const [secret, setSecret] = useState("");
  const [books, setBooks] = useState<Book[]>();
  const [book, setBook] = useState("");
  const [busy, setBusy] = useState(false);
  /** Die Anmeldung läuft im Browser: „Cancel“ geht, und ein geschlossenes Fenster wird genannt (E8-030). */
  const [waits, setWaits] = useState(false);
  const [shut, setShut] = useState(false);
  const [failure, setFailure] = useState<string>();
  const abort = useRef<AbortController | undefined>(undefined);
  /** Der Server hat schon einen Google-Client (derselbe wie für Gmail): dann hier nicht noch einmal eintragen. */
  const [configured, setConfigured] = useState<boolean>();
  const [manual, setManual] = useState(false);
  useEffect(() => {
    let live = true;
    void serverAccess().then(async (s) => {
      if (!live) return;
      if (!s) return setFailure("Connect a Based server in Settings → Sync before adding an address book.");
      setServer(s);
      if (google || microsoft) {
        const ready = await sharedClient(s, google ? "google" : "microsoft");
        if (live) setConfigured(ready);
      }
    }).catch(() => { if (live) setFailure("Could not check your Based server. Reopen this form to try again."); });
    return () => { live = false; abort.current?.abort(); };
  }, [google, microsoft]);
  const oauth = google || microsoft;
  const needsSetup = oauth && configured === false && !manual;
  const ask = oauth && manual;
  const redirect = server ? server.url.replace(/\/+$/, "") + "/oauth/callback" : "";
  const problem = ask && google ? googleClientProblem(user) : undefined;
  /** Verbunden: auf Wunsch gleich einschalten. Scheitert das, steht die Verbindung trotzdem und die Zeile sagt, woran es liegt. */
  const finish = async (added: Account, stop: AbortController) => {
    if (!start || !server) return onDone("Address book connected. Sync is paused: choose Manage → Enable sync in its row when you’re ready.");
    const on = await request<Account>(server, sync + "/" + encodeURIComponent(added.id), "PUT", { enabled: true }).catch(() => undefined);
    if (stop.signal.aborted) return;
    onDone(!on || on.error ? "Address book connected, but the first sync did not finish. Based tries again in a few minutes."
      : `Address book connected. ${on.linked === 1 ? "1 person is" : `${on.linked} people are`} in step.`);
  };
  const save = async () => {
    if (!server || (oauth && configured === undefined)) return;
    if (needsSetup) { setManual(true); return; }
    if (device) {
      // Der Klick kopiert und öffnet zugleich: auf der Seite von Microsoft fehlt dann nur noch das Einfügen.
      const opened = openPage(device.url);
      setCopied(await copyText(device.code));
      return void opened.catch(() => setFailure(`Open ${device.url} yourself and enter the code.`));
    }
    if (busy) return;
    setFailure(undefined);
    setBusy(true);
    const stop = new AbortController();
    abort.current = stop;
    let popup: Window | null = null;
    let look: ReturnType<typeof setInterval> | undefined;
    let added: Account | { choices: Book[] };
    try {
      if (microsoft) {
        const code = await request<DeviceCode>(server, source + "microsoft/start", "POST", ask ? { clientID: user.trim() } : {});
        code.url = microsoftPage(code.url);
        if (stop.signal.aborted) return;
        setDevice(code);
        setBusy(false);
        const until = Date.now() + code.expiresMs;
        for (;;) {
          await new Promise((next) => setTimeout(next, code.intervalMs));
          if (stop.signal.aborted) return;
          if (Date.now() > until) throw new Error("The code has expired. Start again.");
          const answer = await request<Account | { pending: true }>(server, source + "microsoft/finish", "POST", { state: code.state })
            // Ein Aussetzer im Netz beendet die Anmeldung nicht; eine Antwort des Servers schon.
            .catch((e: Error & { status?: number }) => { if (e.status === undefined || e.status >= 500) return { pending: true as const }; throw e; });
          if (!("pending" in answer)) { added = answer; break; }
        }
        setBusy(true);
      } else if (google) {
        if (!isTauri()) {
          popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
          if (!popup) throw new Error("Allow the Google sign-in window and try again.");
          popup.opener = null;
        }
        const grant = await request<{ url: string; state: string }>(server, source + "google/start", "POST",
          ask ? { clientID: user, clientSecret: secret, redirect } : { redirect });
        if (stop.signal.aborted) return;
        if (new URL(grant.url).origin !== "https://accounts.google.com") throw new Error("Invalid Google sign-in address.");
        if (popup) popup.location.replace(grant.url);
        else await (await import("@tauri-apps/plugin-opener")).openUrl(grant.url);
        setWaits(true);
        // Nur ein Hinweis, kein Abbruch: manche Browser melden ein Fenster als geschlossen, sobald es bei Google ist.
        const opened = popup;
        if (opened) look = setInterval(() => setShut(opened.closed), 1000);
        const code = await waitAtServer(server, grant.state, stop.signal);
        setWaits(false);
        if (stop.signal.aborted) return;
        added = await request<Account>(server, source + "google/finish", "POST", { state: grant.state, code });
      } else {
        added = await request<Account | { choices: Book[] }>(server, source + "carddav", "POST",
          { provider, user, password: secret, ...(carddav ? { server: address } : {}), ...(book ? { book } : {}) });
        if ("choices" in added) {
          setBooks(added.choices);
          setBook(added.choices[0]?.id ?? "");
          return;
        }
      }
      popup?.close();
      if (!stop.signal.aborted && !("choices" in added)) await finish(added, stop);
    } catch (e) {
      if (!stop.signal.aborted) setDevice(undefined);
      if (!stop.signal.aborted) setFailure(e instanceof Error ? e.message : "Unable to connect this address book.");
    } finally { clearInterval(look); popup?.close(); setBusy(false); setWaits(false); setShut(false); }
  };
  const other = (setter: (value: string) => void) => (value: string) => { setter(value); setFailure(undefined); setBooks(undefined); setBook(""); };
  const hosted = provider === "icloud" || provider === "infomaniak" || provider === "fastmail" ? passwords[provider] : undefined;
  const ready = google ? !ask || (!!secret && !!user.trim() && !problem) : microsoft ? !ask || !!user.trim()
    : !!secret && (carddav ? !!user.trim() && !!address.trim() : user.includes("@"));
  if (device) return (
    <ConnectionForm submit={copied ? "Open Microsoft again" : "Copy code and open Microsoft"} busy={busy} onSubmit={() => void save()} onCancel={onCancel}>
      <p className="t-desc">Enter this code on Microsoft’s page and sign in there. Based continues by itself.</p>
      <BasedField label="Code" value={device.code} readOnly />
      <p className="t-desc" role="status">{copied ? "Code copied. Waiting for you to finish at Microsoft…" : "Waiting for you to sign in at Microsoft…"}</p>
      {failure ? <p className="t-desc" role="alert">{failure}</p> : null}
    </ConnectionForm>
  );
  return (
    <ConnectionForm submit={needsSetup ? `Set up ${google ? "Google" : "Microsoft"} manually` : google ? "Sign in with Google" : microsoft ? "Sign in with Microsoft" : "Connect address book"} busy={busy} waits={waits}
      disabled={!server || (oauth && configured === undefined) || !ready} onSubmit={() => void save()} onCancel={onCancel}>
      {google ? <p className="t-desc">For Gmail and Contacts with one sign-in, connect Gmail instead and include Contacts there.</p>
        : provider === "icloud" ? <p className="t-desc">Already connected iCloud Mail and Calendar? Then choose Manage → Enable contact sync in its row. No second password.</p>
        : provider === "fastmail" ? <p className="t-desc">Already connected Fastmail Mail and Calendar? Then choose Manage → Enable contact sync in its row. No second password.</p>
        : microsoft ? <p className="t-desc">For Outlook.com, Hotmail and Microsoft 365. Syncs your main contacts folder.</p>
        : carddav ? <p className="t-desc">For Nextcloud, mailbox.org and any other server with CardDAV.</p> : null}
      <p className="t-desc">Contacts only. Your Based server stores the sign-in encrypted. Deletions always wait for your approval.</p>
      {oauth && !ask ? configured === undefined ? (
        failure ? null : <p className="t-desc" role="status">Checking your Based server…</p>
      ) : needsSetup ? (
        <p className="t-desc" role="status">{google ? "Google" : "Microsoft"} sign-in is not set up on this server. Ask your administrator to enable it, then reopen this form.</p>
      ) : <>
        <p className="t-desc" data-testid={`contacts-${provider}-shared`}>{google ? "Choose your account on Google’s page and allow access to your contacts."
          : "You sign in on Microsoft’s own page with a short code. Based never sees your password."}</p>
        <BasedButton variant="ghost" disabled={busy} label="Advanced setup" onClick={() => setManual(true)} />
      </> : oauth ? <>
        <BasedButton variant="ghost" disabled={busy} label="Close manual setup" onClick={() => { setManual(false); setUser(""); setSecret(""); setFailure(undefined); }} />
        {google ? <>
          <p className="t-desc">Enable the People API in <a href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud</a>, create a web OAuth client and register this redirect address.</p>
          <SetupPrompt disabled={busy} text={googleSetupPrompt({ app: "Based", redirect, scopes: ["https://www.googleapis.com/auth/contacts"], apis: ["People API"] })} />
          {redirect ? <div>
            <p className="t-desc" style={{ overflowWrap: "anywhere", userSelect: "text" }}>{redirect}</p>
            <BasedButton variant="secondary" label={copied ? "Copied" : "Copy redirect address"} onClick={() => void copyText(redirect).then(setCopied)} />
          </div> : null}
          <p className="t-desc">Only need them once? Export a vCard from Google Contacts and choose Import people… in People. No setup needed.</p>
        </> : <>
          <p className="t-desc">Microsoft needs a one-time app registration for your server, without a secret. In <a href="https://entra.microsoft.com/" target="_blank" rel="noopener noreferrer">Microsoft Entra</a>, register an app for work, school and personal accounts, then turn on “Allow public client flows” under Authentication.</p>
          <SetupPrompt disabled={busy} secret={false} text={microsoftSetupPrompt("Based")} />
        </>}
      </> : hosted ? <><p className="t-desc">Use your account email and an app password from <a href={hosted.url} target="_blank" rel="noopener noreferrer">{hosted.provider}</a>, not your normal password.</p>
        <SetupPrompt disabled={busy} text={secretSetupPrompt({ kind: "app password", provider: hosted.provider, url: hosted.url })} /></> : null}
      {carddav ? <BasedField label="Server address" value={address} onChange={other(setAddress)} placeholder="cloud.example.com" autoFocus autoComplete="off" required disabled={busy}
        hint="The server name is enough for Nextcloud. Otherwise paste the CardDAV address from your provider." /> : null}
      {(google || microsoft) && !ask ? null : <>
        <BasedField label={google ? "Web client ID" : microsoft ? "Application (client) ID" : carddav ? "User name" : "Account email"} type={hosted ? "email" : "text"} value={user}
          onChange={other(setUser)} autoFocus={!carddav} autoComplete="off" required disabled={busy} {...(problem ? { error: problem } : {})} />
        {microsoft ? null : <BasedField label={google ? "Client secret" : "App password"} type="password" value={secret}
          onChange={(value) => { setSecret(value); setFailure(undefined); }} autoComplete="off" required disabled={busy} />}
      </>}
      {books ? <BasedPicker label="Address book" value={book} onChange={setBook} disabled={busy} options={books.map((b) => ({ id: b.id, label: b.name }))} /> : null}
      <BasedCheck label="Start syncing right away" checked={start} onChange={setChoice} disabled={busy}
        description={first ? "People and this address book are kept in step, both ways." : "You already sync another address book. Its people would be uploaded here too, and the other way round."} />
      {waits ? <p className="t-desc" role="status">{shut ? "The sign-in window looks closed. If you finished signing in, this takes a moment. Otherwise cancel and start again." : "Finish signing in with Google in the other window."}</p> : null}
      {failure ? <p className="t-desc" role="alert">{failure}</p> : null}
    </ConnectionForm>
  );
}

const CALENDAR_LOGINS: ReadonlySet<string> = new Set(["account:icloud", "account:fastmail", "caldav:infomaniak", "caldav:other"]);

export function contactsConnectionSource(): ConnectionSource & { withSharedContacts(item: ConnectionItem): ConnectionItem } {
  let version = 0, outstanding = 0;
  let accounts: Account[] = [];
  let from: string | undefined, offline = false, unseen = false, loaded = false;
  const listeners = new Set<() => void>();
  const refresh = async () => {
    const revision = ++outstanding;
    const server = await serverAccess();
    // Nur „kennt der Server nicht“ heißt: nichts da. Ist er gerade nicht zu erreichen, bleibt der letzte Stand stehen.
    let failed = false;
    const data = server && await request<{ accounts: Account[] }>(server, sync).catch((e: { status?: number }) => { failed = !e?.status || e.status >= 500; return undefined; });
    if (revision !== outstanding) return;
    const same = server?.url === from;
    from = server?.url;
    unseen = failed;
    offline = failed && same;
    if (!offline) accounts = data?.accounts ?? [];
    loaded = !!data;
    version++;
    for (const fn of listeners) fn();
  };
  const run = async (path: string, method: string, payload?: object) => {
    const server = await serverAccess();
    if (!server) throw new Error("Connect to your Based server first.");
    await request(server, path, method, payload);
    await refresh();
  };
  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  // Nur wenn feststeht, dass noch kein Adressbuch abgleicht: ein zweites bekäme sonst ungefragt die Leute aus dem ersten.
  const first = () => loaded && !accounts.some((a) => a.enabled || a.linked > 0);
  const forms = Object.fromEntries((Object.keys(providers) as Provider[]).map((provider) => [provider, ({ onDone, onCancel }: { onDone(message?: string): void; onCancel(): void }) =>
    <ContactForm provider={provider} first={useSyncExternalStore(subscribe, first)} onCancel={onCancel} onDone={(message) => { void refresh(); onDone(message); }} />])) as unknown as Record<Provider, ConnectionOffer["Form"]>;
  return {
    id: "contacts", subscribe,
    getVersion: () => version, refresh: () => { void refresh(); }, unreachable: () => (unseen ? "Address books" : undefined),
    offers: () => (Object.keys(providers) as Provider[]).map((provider): ConnectionOffer => ({
      id: "contacts:" + provider, group: "accounts", name: providers[provider], icon: "person",
      purpose: "Sync one address book with People in both directions. Review deletions before applying them.",
      access: "write", how: provider === "google" ? "1 server sign-in" : provider === "microsoft" ? "Sign-in with a code" : provider === "icloud" ? "Standalone app password" : "App password", keywords: ["carddav", "contacts", "people", "phone"],
      Form: forms[provider],
    })),
    // Link by server ID, never by an editable display name. No implicit two-way sync.
    withSharedContacts(item) {
      const google = item.offerID === "mail:google";
      // Jede Kalender-Anmeldung über CalDAV öffnet beim selben Anbieter auch das Adressbuch (contacts-sync.ts am Server).
      if (!google && !CALENDAR_LOGINS.has(item.offerID ?? "")) return item;
      const account = google ? accounts.find(a => a.provider === "google" && a.gmailAccountID && "mail:" + a.gmailAccountID === item.id)
        : accounts.find(a => !a.provider && "caldav:" + a.id === item.id);
      if (!account || (!google && !account.enabled && accounts.some(a => a.provider && !a.gmailAccountID && a.provider !== "google" && a.provider !== "microsoft" && a.user.toLowerCase() === account.user.toLowerCase()))) return item;
      const prefix = google ? "contacts-google-" : "contacts-";
      const path = sync + "/" + encodeURIComponent(account.id);
      const status = offline ? "Contacts: the server could not be reached" : !account.enabled ? "Contacts off" : account.report?.held ? "Review deletions in People" : account.error || "Contacts · " + account.linked + " linked";
      const actions = item.actions.map(a => google && a.id === "remove"
        ? { ...a, confirm: "Remove this Google sign-in and stop mail and contact sync. Existing Google mail and contacts stay in Google." } : a);
      const showDetail = item.state === "reconnect" || (item.icon === "calendar" && item.state === "connecting");
      return { ...item, stateText: showDetail && item.stateText ? item.stateText + " · " + status : status,
        actions: [...actions, account.enabled
          ? { id: prefix + "pause", label: "Pause contact sync", run: () => run(path, "PUT", { enabled: false }) }
          : { id: prefix + "enable", label: "Enable contact sync", confirmTitle: "Enable contact sync for", danger: true,
              confirm: google ? "Sync People and Google Contacts in both directions. Contacts from other accounts can be uploaded. Deletions wait for your approval."
                : "Use this calendar login to sync People and the contacts of this account in both directions. This can upload contacts from other accounts and propagate changes and deletions.",
              run: () => run(path, "PUT", { enabled: true }) }],
      };
    },
    items: () => accounts.filter(a => a.provider && !a.gmailAccountID).map((a): ConnectionItem => {
      const path = sync + "/" + encodeURIComponent(a.id);
      return {
        id: "contacts:" + a.id, offerID: "contacts:" + a.provider, group: "accounts", name: a.name, icon: "person",
        detail: [a.user, a.book, a.error || a.linked + " linked"].filter(Boolean).join(" · "),
        state: !a.enabled ? "paused" : a.report?.held ? "paused" : a.error ? "reconnect" : "connected",
        ...(offline ? { stateText: "The server could not be reached" } : a.enabled && a.report?.held ? { stateText: "Review deletions in People" } : {}),
        actions: [
          ...(a.enabled ? [
            { id: "sync", label: "Sync now", run: () => run(path + "/run", "POST", {}) },
            { id: "pause", label: "Pause sync", run: () => run(path, "PUT", { enabled: false }) },
          ] : [{ id: "enable", label: "Enable sync", confirmTitle: "Enable sync for", danger: true,
            confirm: "This copies contacts in both directions. People with email or phone numbers can be uploaded to this address book, including people from other linked accounts. Deletions wait for your approval.",
            run: () => run(path, "PUT", { enabled: true }) }]),
          { id: "remove", label: "Disconnect", danger: true, confirm: "Remove the stored credentials and stop sync. Existing contacts stay in both address books.",
            run: () => run(source + encodeURIComponent(a.id), "DELETE") },
        ],
      };
    }),
  };
}
