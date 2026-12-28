// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton, BasedField, BasedPicker } from "@based/ui/astryx";
import { withOperation } from "@based/brain/mail";
import { useEffect, useRef, useState } from "react";
import { copyText } from "../shell/copyText.js";
import { googleSetupPrompt, secretSetupPrompt } from "./setupPrompt.js";
import { SetupPrompt } from "./SetupPromptButton.js";
import { isTauri } from "../desktop.js";
import { serverAccess } from "../mail/store.js";
import { ConnectionForm } from "./builtin.js";
import { googleClientProblem, waitAtServer } from "./oauth.js";
import type { ConnectionItem, ConnectionOffer, ConnectionSource } from "./sources.js";

const providers = { google: "Google Contacts", icloud: "iCloud Contacts", infomaniak: "Infomaniak Contacts" };
type Provider = keyof typeof providers;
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

/** Hat der Server schon einen Google-Client hinterlegt (BASED_GMAIL_CLIENT_ID, derselbe wie für Gmail)? */
export async function sharedGoogleClient(server: Pick<Server, "url" | "token">, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<boolean> {
  try {
    const response = await fetcher(server.url.replace(/\/+$/, "") + source + "google/client",
      { headers: { Authorization: "Bearer " + server.token }, redirect: "error", cache: "no-store" });
    return response.ok && ((await response.json()) as { configured?: unknown }).configured === true;
  } catch { return false; }
}

/** Client-ID und Secret nur abfragen, wenn der Server keinen Client hat oder ein anderer gewünscht ist. */
export const needsGoogleClient = (google: boolean, configured: boolean, manual: boolean): boolean => google && (manual || !configured);

function ContactForm({ provider, onDone, onCancel }: {
  provider: Provider; onDone(message?: string): void; onCancel(): void;
}) {
  const google = provider === "google";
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
  const [configured, setConfigured] = useState(false);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    void serverAccess().then((s) => {
      if (!s) return setFailure("Connect a Based server in Settings → Sync before adding an address book.");
      setServer(s);
      // Ältere Server kennen die Frage nicht (404): dann bleibt es beim Formular mit Client-ID und Secret.
      if (google) void sharedGoogleClient(s).then(setConfigured);
    });
    return () => abort.current?.abort();
  }, [google]);
  const ask = needsGoogleClient(google, configured, manual);
  const redirect = server ? server.url.replace(/\/+$/, "") + "/oauth/callback" : "";
  const problem = ask ? googleClientProblem(user) : undefined;
  const save = async () => {
    if (!server || busy) return;
    setFailure(undefined);
    setBusy(true);
    const stop = new AbortController();
    abort.current = stop;
    let popup: Window | null = null;
    let look: ReturnType<typeof setInterval> | undefined;
    try {
      if (google) {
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
        await request(server, source + "google/finish", "POST", { state: grant.state, code });
      } else {
        const added = await request<Account | { choices: Book[] }>(server, source + "carddav", "POST",
          { provider, user, password: secret, ...(book ? { book } : {}) });
        if ("choices" in added) {
          setBooks(added.choices);
          setBook(added.choices[0]?.id ?? "");
          return;
        }
      }
      if (!stop.signal.aborted) onDone("Address book connected. Sync is paused: choose Manage → Enable sync in its row when you’re ready.");
    } catch (e) {
      if (!stop.signal.aborted) setFailure(e instanceof Error ? e.message : "Unable to connect this address book.");
    } finally { clearInterval(look); popup?.close(); setBusy(false); setWaits(false); setShut(false); }
  };
  return (
    <ConnectionForm submit={google ? "Sign in with Google" : "Connect address book"} busy={busy} waits={waits}
      disabled={!server || (google && !ask ? false : !secret || !user.trim() || (google ? !!problem : !user.includes("@")))}
      onSubmit={() => void save()} onCancel={onCancel}>
      {google ? <p className="t-desc">For Gmail and Contacts with one sign-in, connect Gmail instead and include Contacts there.</p>
        : provider === "icloud" ? <p className="t-desc">Already connected iCloud Mail and Calendar? Then choose Manage → Enable contact sync in its row. No second password.</p> : null}
      <p className="t-desc">Contacts only. Sync starts paused: turn it on in the row’s menu to sync with People. Your Based server stores the sign-in encrypted.</p>
      {google && !ask ? <>
        <p className="t-desc" data-testid="contacts-google-shared">Your Based server already has a Google client, the one Gmail uses. Sign in once; no client ID or secret needed here.</p>
        <BasedButton variant="ghost" disabled={busy} label="Use a different Google client" onClick={() => setManual(true)} />
      </> : google ? <>
        {configured ? <BasedButton variant="ghost" disabled={busy} label="Use configured client" onClick={() => { setManual(false); setUser(""); setSecret(""); }} /> : null}
        <p className="t-desc">Enable the People API in <a href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud</a>. Create a web OAuth client and register this redirect address.</p>
        <SetupPrompt disabled={busy} text={googleSetupPrompt({ app: "Based", redirect, scopes: ["https://www.googleapis.com/auth/contacts"], apis: ["People API"] })} />
        {redirect ? <div>
          <p className="t-desc" style={{ overflowWrap: "anywhere", userSelect: "text" }}>{redirect}</p>
          <BasedButton variant="secondary" label={copied ? "Copied" : "Copy redirect address"} onClick={() => void copyText(redirect).then(setCopied)} />
        </div> : null}
      </> : <><p className="t-desc">Use your account email and an app password from {provider === "icloud" ?
        <a href="https://account.apple.com/" target="_blank" rel="noopener noreferrer">Apple Account</a> :
        <a href="https://manager.infomaniak.com/" target="_blank" rel="noopener noreferrer">Infomaniak Manager</a>}.</p>
        <SetupPrompt disabled={busy} text={secretSetupPrompt({ kind: "app password", provider: provider === "icloud" ? "Apple Account" : "Infomaniak", url: provider === "icloud" ? "https://account.apple.com/" : "https://manager.infomaniak.com/" })} /></>}
      {google && !ask ? null : <>
        <BasedField label={google ? "Web client ID" : "Account email"} type={google ? "text" : "email"} value={user}
          onChange={(value) => { setUser(value); setFailure(undefined); setBooks(undefined); setBook(""); }}
          autoFocus autoComplete="off" required disabled={busy} {...(problem ? { error: problem } : {})} />
        <BasedField label={google ? "Client secret" : "App password"} type="password" value={secret}
          onChange={(value) => { setSecret(value); setFailure(undefined); }} autoComplete="off" required disabled={busy} />
      </>}
      {books ? <BasedPicker label="Address book" value={book} onChange={setBook} disabled={busy} options={books.map((b) => ({ id: b.id, label: b.name }))} /> : null}
      {waits ? <p className="t-desc" role="status">{shut ? "The sign-in window looks closed. If you finished signing in, this takes a moment. Otherwise cancel and start again." : "Finish signing in with Google in the other window."}</p> : null}
      {failure ? <p className="t-desc" role="alert">{failure}</p> : null}
    </ConnectionForm>
  );
}

export function contactsConnectionSource(): ConnectionSource & { withSharedContacts(item: ConnectionItem): ConnectionItem } {
  let version = 0, outstanding = 0;
  let accounts: Account[] = [];
  let from: string | undefined, offline = false, unseen = false;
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
    version++;
    for (const fn of listeners) fn();
  };
  const run = async (path: string, method: string, payload?: object) => {
    const server = await serverAccess();
    if (!server) throw new Error("Connect to your Based server first.");
    await request(server, path, method, payload);
    await refresh();
  };
  return {
    id: "contacts", subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    getVersion: () => version, refresh: () => { void refresh(); }, unreachable: () => (unseen ? "Address books" : undefined),
    offers: () => (Object.keys(providers) as Provider[]).map((provider): ConnectionOffer => ({
      id: "contacts:" + provider, group: "accounts", name: providers[provider], icon: "person",
      purpose: "Sync one address book with People in both directions. Review deletions before applying them.",
      access: "write", how: provider === "google" ? "1 server sign-in" : provider === "icloud" ? "Standalone app password" : "App password", keywords: ["carddav", "contacts", "people", "phone"],
      Form: ({ onDone, onCancel }) => <ContactForm provider={provider} onCancel={onCancel}
        onDone={(message) => { void refresh(); onDone(message); }} />,
    })),
    // Link by server ID, never by an editable display name. No implicit two-way sync.
    withSharedContacts(item) {
      const google = item.offerID === "mail:google";
      if (!google && item.offerID !== "account:icloud") return item;
      const account = google ? accounts.find(a => a.provider === "google" && a.gmailAccountID && "mail:" + a.gmailAccountID === item.id)
        : accounts.find(a => !a.provider && "caldav:" + a.id === item.id);
      if (!account || (!google && !account.enabled && accounts.some(a => a.provider === "icloud" && a.user.toLowerCase() === account.user.toLowerCase()))) return item;
      const prefix = google ? "contacts-google-" : "contacts-";
      const path = sync + "/" + encodeURIComponent(account.id);
      const status = offline ? "Contacts: the server could not be reached" : !account.enabled ? "Contacts off" : account.report?.held ? "Review deletions in People" : account.error || "Contacts · " + account.linked + " linked";
      const actions = item.actions.map(a => google && a.id === "remove"
        ? { ...a, confirm: "Remove this Google sign-in and stop mail and contact sync. Existing Google mail and contacts stay in Google." } : a);
      return { ...item, stateText: item.state === "reconnect" && item.stateText ? item.stateText + " · " + status : status,
        actions: [...actions, account.enabled
          ? { id: prefix + "pause", label: "Pause contact sync", run: () => run(path, "PUT", { enabled: false }) }
          : { id: prefix + "enable", label: "Enable contact sync", confirmTitle: "Enable contact sync for", danger: true,
              confirm: google ? "Sync People and Google Contacts in both directions. Contacts from other accounts can be uploaded. Deletions wait for your approval."
                : "Use this calendar login to sync People and iCloud Contacts in both directions. This can upload contacts from other accounts and propagate changes and deletions.",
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
