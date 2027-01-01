// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die drei eingebauten Quellen der Verbindungen-Seite: Kalender (calendar/store.ts), Werkzeuge für Agenten
// (MCP, chat/mcp.ts) und KI-Anbieter (chat/aiConfig.ts). Hier steht nur die Abbildung auf Zeilen und die Formulare;
// gespeichert und verbunden wird in den Bereichen selbst. Geheimnisse (Kalender-Adresse, Token, Schlüssel) gehen
// verschlüsselt an den Based-Server (./shared.ts) oder in die Ablage des Geräts und stehen nie in einer Zeile.
import { githubSourceFor } from "./githubSource.js";
import { CATALOG_CATEGORIES, catalogUsable, connectionFromCatalog, MCP_CATALOG, oauthRefFor, validateConnection, type CatalogEntry, type Connection } from "@based/brain";
import { storeOwnApp } from "@based/brain/mcp";
import { BasedButton, BasedCheck, BasedField } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { calendarStore, type CalendarInfo } from "../calendar/store.js";
import { ChatGPTPanel, ClaudePlanPanel } from "../chat/AiSettingsSection.js";
import { ProviderEditor } from "../chat/ProviderEditor.js";
import { aiConfig, PROVIDERS, providerInfo, type AiConfig, type ProviderKind } from "../chat/aiConfig.js";
import { mcpRuntime, type McpRuntime } from "../chat/mcp.js";
import { connectGoogleServices, googlePermissions, googleServices, googleToolStatus, trustedGoogleService } from "./googleWorkspace.js";
import { secretVault } from "../shell/storage.js";
import { relative } from "../shell/format.js";
import type { IconName } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { CALENDAR_KINDS, calendarState, keyReach, placeText, providerListed, providerState, toolAccess, toolState, type CalendarKind } from "./model.js";
import { serverAuthorization } from "../mail/googleSignIn.js";
import { mailConnectionSource } from "../mail/connectionSource.js";
import { missingCalendar } from "./linkedAccounts.js";
import { AddMailConnection } from "../mail/AddMailConnection.js";
import { mailStore, serverAccess } from "../mail/store.js";
import { GOOGLE_WORKSPACE } from "./providers.js";
import { contactsConnectionSource, sharedClient } from "./contactSource.js";
import { accountConnectionSource } from "./accountSource.js";
import { googleClient, googleClientProblem, reserveSignInWindow, signIn, signInRedirect } from "./oauth.js";
import { appSetupPrompt, GOOGLE_API_FOR_HOST, googleSetupPrompt } from "./setupPrompt.js";
import { SetupPrompt } from "./SetupPromptButton.js";
import { PLACES } from "../desktop/localServer.js";
import { isTauri } from "../desktop.js";
import { CalDavForm, caldavConnectionSource } from "../calendar/caldav.js";
import { GoogleCalendarForm, googleCalendarMissing } from "../calendar/googleCalendar.js";
import { ConnectionForm } from "./ConnectionForm.js";
export { ConnectionForm };
import { sharedAccounts } from "./shared.js";
import { OwnServiceEdit, OwnServiceForm } from "./OwnServiceForm.js";
import { SHARE_LABEL, ShareCheck, useShare } from "./ShareCheck.js";
import { registerConnectionSource, type ConnectionItem, type ConnectionOffer, type ConnectionSource } from "./sources.js";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Quelle über einem Store mit `subscribe`: zählt die Stände mit. */
function sourceOf(id: string, subscribe: (fn: () => void) => () => void, rest: Pick<ConnectionSource, "items" | "offers" | "refresh">): ConnectionSource {
  let version = 0;
  return { id, subscribe: (fn) => subscribe(() => { version++; fn(); }), getVersion: () => version, ...rest };
}

// MARK: Kalender

function CalendarForm({ kind, onDone, onCancel }: { kind: CalendarKind; onDone(message?: string, id?: string): void; onCancel(): void }) {
  const [url, setURL] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const share = useShare();
  const add = () => {
    setBusy(true); setError(undefined);
    calendarStore().add({ name, url, everywhere: share.on }).then((c) => onDone(`Connected ${c.name}.`, `calendar:${c.id}`), (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <ConnectionForm submit="Connect calendar" busy={busy} disabled={!url.trim()} onSubmit={add} onCancel={onCancel}>
      <p className="t-desc">{kind.steps}</p>
      <p className="t-desc" data-testid="calendar-link-note">Based only reads this calendar: its events show in Calendar and on Home, and you cannot change them here.{share.offered ? "" : " The link is stored encrypted on this device and is not synced."}</p>
      <BasedField label="Calendar link" type="url" disabled={busy} value={url} onChange={(v) => { setURL(v); setError(undefined); }} placeholder={kind.placeholder} autoComplete="off" autoFocus {...(error ? { error } : {})} />
      <BasedField label="Name" value={name} onChange={setName} disabled={busy} placeholder="Optional, for example Work" />
      <ShareCheck share={share} disabled={busy} then="Your other devices show these events too." />
    </ConnectionForm>
  );
}

function calendarItem(c: CalendarInfo): ConnectionItem {
  const store = calendarStore();
  return {
    ...(linkOffer(c.host) ? { offerID: linkOffer(c.host)! } : {}),
    id: `calendar:${c.id}`, group: "accounts", name: c.name, detail: [c.host, "read-only link", placeText(c.place)].filter(Boolean).join(" · "), icon: "calendar",
    ...calendarState(c, (ms) => relative(new Date(ms))),
    actions: [
      ...(c.paused ? [{ id: "resume", label: "Resume", run: () => store.setPaused(c.id, false) }] : [
        { id: "reconnect", label: "Update now", run: () => store.refresh(true) },
        { id: "pause", label: "Pause", run: () => store.setPaused(c.id, true) },
      ]),
      ...(c.place === "device" && store.canShare() ? [{ id: "share", label: SHARE_LABEL, run: () => store.share(c.id) }] : []),
      { id: "remove", label: "Remove", danger: true, confirm: `Based forgets the link and stops showing these events${c.place === "everywhere" ? " on all your devices" : ""}. The calendar itself does not change.`, run: () => store.remove(c.id) },
    ],
  };
}

/** Angebot, über das ein Kalender-Link kam: nur für das Logo und „schon verbunden“ im Marktplatz, nach dem Host. */
export function linkOffer(host: string | undefined): string | undefined {
  if (!host) return undefined;
  if (/(^|\.)google\.com$/i.test(host)) return "calendar:google";
  if (/(^|\.)icloud\.com$/i.test(host)) return "calendar:icloud";
  return "calendar:ics";
}

const calendarSource = (): ConnectionSource => {
  const store = calendarStore();
  return sourceOf("calendars", store.subscribe, {
    items: () => store.getState().calendars.map(calendarItem),
    offers: () => CALENDAR_KINDS.map((k): ConnectionOffer => ({
      id: `calendar:${k.id}`, group: "accounts", name: k.name, purpose: k.purpose, icon: "calendar", keywords: ["calendar", ...k.keywords],
      Form: (p) => <CalendarForm kind={k} {...p} />,
    })),
    refresh: () => void store.refresh().catch(() => undefined),
  });
};

// MARK: Werkzeuge (MCP)

function ToolForm({ rt, entry, onDone, onCancel }: { rt: McpRuntime; entry?: CatalogEntry | undefined; onDone(message?: string, id?: string): void; onCancel(): void }) {
  const [name, setName] = useState(entry?.name ?? "");
  const [url, setURL] = useState(entry?.url ?? "");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const problem = name.trim() && url.trim() ? validateConnection({ name, transport: "http", url }) : undefined;
  // Eine http://-Adresse meint meist diesen Rechner; der Server würde sie nicht erreichen.
  const share = useShare(!/^\s*http:/i.test(url));
  const add = () => {
    setBusy(true); setError(undefined);
    const input = entry ? { ...connectionFromCatalog(entry), name: name.trim() } : { name: name.trim(), transport: "http" as const, url: url.trim() };
    // Erst melden, wenn feststeht, ob der Server antwortet: die Meldung sagt dann, ob es verbunden ist oder was fehlt.
    rt.add(input, token, share.on).then(async (c) => { await rt.verifyNew([c.id]).catch(() => undefined); return c; })
      .then((c) => onDone(`Added ${c.name}.`, `tool:${c.id}`), (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <ConnectionForm submit="Connect" busy={busy} disabled={!name.trim() || !url.trim() || Boolean(problem) || (entry?.auth === "token" && !token.trim())} onSubmit={add} onCancel={onCancel}>
      <p className="t-desc">
        {entry ? `${entry.purpose} ` : "Any MCP server with a Streamable HTTP address. "}
        {share.offered ? "Tools are available in chat." : "Tools are available in chat. Choose “Let agents use it” in Connections to share them with agents."}
      </p>
      <BasedField label="Name" value={name} onChange={setName} placeholder="For example Tracker" required disabled={busy} {...(entry ? {} : { autoFocus: true })} />
      {entry ? null : <BasedField label="Server address" type="url" value={url} onChange={setURL} placeholder="https://…/mcp" autoComplete="off" required disabled={busy} {...(problem ? { error: problem } : {})} />}
      <BasedField label="Token" type="password" value={token} disabled={busy} onChange={(v) => { setToken(v); setError(undefined); }} autoComplete="off" {...(entry ? { autoFocus: true } : {})}
        placeholder={entry?.auth === "token" ? "Paste your access token" : "Optional"} {...(error ? { error } : {})}
        hint={entry?.note ? `${entry.note} It is only sent to ${entry.name}.` : entry?.auth === "token" ? `Create a personal access token for ${entry.name}. ${share.offered ? `It is only sent to ${entry.name}` : `It is stored encrypted on this device and only sent to ${entry.name}`}.` : `Sent as “Authorization: Bearer …”.${share.offered ? "" : " Stored encrypted on this device."}`} />
      <ShareCheck share={share} disabled={busy} then="Your agents can use it once you let them." />
    </ConnectionForm>
  );
}

const GOOGLE_SETUP = "https://developers.google.com/workspace/guides/configure-mcp-servers";

/**
 * Google uses the configured server login when sharing. Device-only connections can use a separate client.
 */
function OAuthForm({ rt, entry, onDone, onCancel }: { rt: McpRuntime; entry: CatalogEntry; onDone(message?: string): void; onCancel(): void }) {
  const google = entry.oauthClient === "google";
  const [hasClient, setHasClient] = useState<boolean>();
  const [clientID, setClientID] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const shared = sharedAccounts();
  const sharedState = useSyncExternalStore(shared.subscribe, shared.getState);
  const [legacyClient, setLegacyClient] = useState(false);
  const [viaServer, setViaServer] = useState(false);
  const [otherClient, setOtherClient] = useState(false);
  useEffect(() => {
    if (!google && !entry.ownApp) return;
    let live = true;
    void Promise.all([google ? googleClient.get() : undefined, shared.refresh(true)]).then(async ([client]) => {
      if (!live) return;
      setHasClient(!!client);
      // Older servers only offer Workspace together with a mailbox.
      if (google && shared.getState().googleWorkspace === undefined) {
        const server = await serverAccess();
        if (server && await sharedClient(server, "google").catch(() => false) && live) setLegacyClient(true);
      }
    });
    return () => { live = false; };
  }, [google, shared, entry.ownApp]);
  const app = entry.ownApp;
  const [signedIn, setSignedIn] = useState<Connection[]>();
  // Snapshot once. The runtime publishes provisional records during sign-in.
  const [existing] = useState(() => googleToolStatus(rt.getState()));
  const [another, setAnother] = useState(false);
  const [selected, setSelected] = useState<string[]>(() => existing.has(entry.id) ? [] : [entry.id]);
  // Ein älterer Server kann Google Drive nicht führen (./shared.ts); ist nur Drive gewählt, gibt es dort nichts zu teilen.
  const serverDrive = sharedState.drive;
  const share = useShare(!google || serverDrive || selected.some((id) => id !== "google-drive"));
  const appReady = !!app && sharedState.appSignIns?.includes(entry.id) === true;
  const managed = share.on && !otherClient && (google ? sharedState.googleWorkspace === true : appReady);
  const manualApp = !!app && otherClient && !signedIn;
  const needClient = google && !managed && (hasClient === false || otherClient);
  const setup = (needClient || (app && !managed)) && !otherClient && !signedIn;
  const problem = needClient ? googleClientProblem(clientID) : undefined;
  // Weiterleitungsadresse dieses Geräts für den Einrichtungs-Prompt (Mac: lokaler Server, Browser: diese Seite).
  const [redirect, setRedirect] = useState<string>();
  useEffect(() => { let on = true; void signInRedirect().then(r => { if (on) setRedirect(r); }); return () => { on = false; }; }, []);
  const choices = googleServices.filter(s => another || !existing.has(s.id));
  const allSelected = choices.length > 0 && choices.every(s => selected.includes(s.id));
  const provider = google ? "Google" : entry.vendor ?? entry.name;
  const running = useRef<AbortController | undefined>(undefined);
  const unshared = useRef<string>(undefined);
  useEffect(() => () => running.current?.abort(), []);
  const go = () => {
    if (setup) { setOtherClient(true); return; }
    const abort = new AbortController();
    running.current = abort;
    let popup: Window | undefined;
    const login = (connection: Connection) => signIn(connection, { signal: abort.signal, popup });
    const close = () => { try { popup?.close(); } catch { /* Already closed. */ } };
    abort.signal.addEventListener("abort", close, { once: true });
    setBusy(true); setError(undefined);
    (async () => {
      let pending = signedIn;
      if (!pending) {
        if (!managed) popup = reserveSignInWindow();
        if (needClient) {
          await googleClient.set({ client_id: clientID, client_secret: clientSecret });
          setHasClient(true); setOtherClient(false); setClientSecret("");
        }
        const serverLogin = { shared, signal: abort.signal, authorize: serverAuthorization };
        if (google) pending = await connectGoogleServices(rt, selected, login, secretVault(), managed ? serverLogin : undefined);
        else {
          if (entry.id === "notion" && rt.getState().connections.some(c=>c.data.catalogID==="notion")) throw new Error("Manage the existing Notion connection to sign in again.");
          const active = shared.captureSession();
          let added: Connection | undefined;
          const prepare = async () => {
            added = await rt.add(connectionFromCatalog(entry));
            if (added.data.url !== entry.url || added.data.catalogID !== entry.id || added.data.exposeToAgents)
              throw new Error("Choose a service from Connections.");
            return added;
          };
          try {
            if (managed) {
              await shared.signInApp(entry.id, async () => (await prepare()).id, serverLogin);
            } else {
              const c = await prepare();
              if (app) await storeOwnApp(secretVault(), oauthRefFor(c.id), { client_id: clientID, client_secret: clientSecret });
              await login(c);
            }
          } catch (e) {
            if (added && (!managed || active())) await rt.remove(added.id).catch(() => undefined);
            throw e;
          }
          pending = [added!];
        }
        close();
        if (share.on && !managed) for (const c of pending) if (rt.canShare(c)) {
          // Die Anmeldung selbst hat geklappt: scheitert nur das Ablegen am Server, gilt sie eben hier.
          await rt.share(c.id).catch((e: unknown) => { unshared.current = message(e); });
        }
        setSignedIn(pending);
      }
      const failed: Connection[] = [];
      const problems: string[] = [];
      const initial = !signedIn && pending.length > 1 ? await rt.verifyNew(pending.map(c => c.id)) : undefined;
      for (const service of pending) {
        try {
          if (!initial) await rt.verify(service.id);
          else if (initial[service.id]?.status !== "ready") throw new Error(initial[service.id]?.error || "Connection is not ready.");
        } catch (e) { failed.push(service); problems.push(service.name + ": " + message(e)); }
      }
      if (failed.length) {
        setSignedIn(failed);
        throw new Error(problems.join(" "));
      }
      return pending.map(c => c.name).join(", ");
    })().then((name) => {
      if (!abort.signal.aborted) onDone(`Connected ${name}${unshared.current ? ` on this device only. ${unshared.current}` : "."}`);
    }, (e: unknown) => {
      if (!abort.signal.aborted) { setBusy(false); setError(message(e)); }
    }).finally(close);
  };
  if ((google || app) && hasClient === undefined) return <p className="t-desc" role="status">Checking {provider} sign-in…</p>;
  if (viaServer) return <AddMailConnection google onDone={onDone} onCancel={() => setViaServer(false)} />;
  return (
    <ConnectionForm submit={setup ? `Set up ${provider} manually` : signedIn ? (busy ? "Testing connection…" : "Test again") : busy ? "Waiting for the sign-in…" : `Sign in with ${provider}`} busy={busy} disabled={(google && !signedIn && !selected.length) || (needClient && !setup && !signedIn && (!clientID.trim() || Boolean(problem))) || (manualApp && (!clientID.trim() || !clientSecret.trim()))} onSubmit={go} onCancel={onCancel} waits={!signedIn}>
      {google ? signedIn ? <p className="t-desc" role="status">
        Google sign-in complete. {busy ? "Checking your tools…" : "Test again checks only the tools below. No new sign-in."}
      </p> : <>
        <div className="conn-google-summary">
          <strong aria-live="polite">{selected.length ? "1 sign-in" : "No sign-in yet"} · {selected.length} of {googleServices.length} selected</strong>
          {choices.length ? <BasedButton variant="ghost" label={allSelected ? "Clear selection" : existing.size && !another ? "Select missing" : "Select all"}
            disabled={busy} onClick={() => setSelected(allSelected ? [] : choices.map(c => c.id))} /> : null}
        </div>
        {legacyClient && !managed ? <div className="conn-shared" data-testid="google-server-client">
          <p className="t-desc">Your Based server already has a Google sign-in set up, the one Gmail uses. {serverDrive ? "Drive, Docs, Sheets, Slides, Gmail, Calendar and Tasks can share it, so you need no second Google client." : "Docs, Sheets, Slides, Gmail, Calendar and Tasks can share it, so you need no second Google client. Only Drive signs in on this device."}</p>
          <BasedButton label="Use the server sign-in" disabled={busy} onClick={() => setViaServer(true)} />
        </div> : null}
        <p className="t-desc">New tools start in chat only. To share a tool with agents later, choose Manage → Let agents use it. No extra sign-in.</p>
        {existing.size ? <>
          <p className="t-desc">Existing connections stay separate. Use Manage to resume or reconnect a tool, or sign in once for additional tools.</p>
          <BasedCheck label="Connect another account" checked={another} disabled={busy}
            onChange={next => { setAnother(next); setSelected([]); }} />
        </> : null}
        <div className="conn-google-options" role="group" aria-label="Google Workspace services">
          {googleServices.map(service => {
            const configured = !another && existing.get(service.id);
            return <BasedCheck key={service.id} label={service.name.replace(" (Google Workspace)", "")}
              description={configured || googlePermissions(service.scopes!)}
              checked={selected.includes(service.id)} disabled={busy || !!configured}
              onChange={checked => setSelected(ids => checked ? [...ids, service.id] : ids.filter(id => id !== service.id))} />;
          })}
        </div>
        {managed ? <p className="t-desc" data-testid="google-workspace-sign-in">Choose your account on Google’s page. Only the selected tools get access. This does not connect a mailbox.</p> : null}
      </> : <p className="t-desc">
        {entry.id==="notion" ? "Based's AI can read and make changes there only after you approve each change." : entry.access === "write" ? "Based's AI can read and make changes there. Changes ask you first unless you let Based work freely." : "Based's AI can read there."}
        {" "}Only chat has access until you choose “Let agents use it”.{share.offered ? "" : " Your sign-in stays encrypted on this device."}{entry.note && !managed ? ` ${entry.note}` : ""}
      </p>}
      {app && !signedIn && (managed || manualApp) ? <BasedButton variant="ghost" disabled={busy}
        label={manualApp ? "Close manual setup" : "Advanced setup"}
        onClick={() => { setOtherClient(!otherClient); setClientID(""); setClientSecret(""); setError(undefined); }} /> : null}
      {app && setup ? <p className="t-desc" role="status">{sharedState.unreachable ? "Could not reach your Based server. Check your connection and reopen this form."
        : appReady ? `Turn on “Use on all my devices” to sign in through your server, or set up ${provider} on this device.`
        : `Ask your administrator to enable ${provider} sign-in on your Based server, or set up your own app.`}</p> : null}
      {app && manualApp ? <>
        <p className="t-desc" data-testid="own-app-hint">
          {entry.name} needs a registered {app.kind}. Enter the client ID and secret for your own app.{" "}
          <a href={entry.docs} target="_blank" rel="noreferrer">How it works</a>
        </p>
        <SetupPrompt disabled={busy} text={appSetupPrompt({ provider: entry.name, kind: app.kind, url: app.url, redirect, settings: app.settings })} />
        {redirect ? <BasedField label="Redirect address" value={redirect} readOnly hint={`Enter this address in your ${entry.name} app.`} /> : null}
        <BasedField label="Client ID" value={clientID} onChange={(v) => { setClientID(v); setError(undefined); }} autoComplete="off" required disabled={busy} />
        <BasedField label="Client secret" type="password" value={clientSecret} onChange={(v) => { setClientSecret(v); setError(undefined); }} autoComplete="off" required disabled={busy} hint={`Stored encrypted and only sent to ${entry.name}.`} />
      </> : null}
      {google && setup && !legacyClient ? <p className="t-desc" role="status">{sharedState.unreachable ? "Could not reach your Based server. Check your connection and reopen this form."
        : share.on ? "Ask your administrator to enable Google sign-in on your Based server, then reopen Connections."
        : sharedState.googleWorkspace ? "Turn on “Use on all my devices” to sign in through your server, or set up Google on this device."
        : "Connect a Based server with Google sign-in in Settings → Sync & server, or set up Google on this device."}</p> : null}
      {needClient && otherClient && !signedIn ? (
        <>
          <p className="t-desc" data-testid="google-client-hint">
            One-time setup for Workspace tools. Create a Google Cloud OAuth client for an AI agent.{" "}
            <a href={GOOGLE_SETUP} target="_blank" rel="noreferrer">How to create it</a>
          </p>
          <SetupPrompt disabled={busy} text={googleSetupPrompt({
            app: isTauri() ? PLACES.appName : "Based", redirect, agent: true,
            scopes: googleServices.filter(g => selected.includes(g.id)).flatMap(g => g.scopes ?? []),
            mcpHosts: googleServices.filter(g => selected.includes(g.id)).map(g => new URL(g.url!).host),
            apis: googleServices.filter(g => selected.includes(g.id)).flatMap(g => GOOGLE_API_FOR_HOST[new URL(g.url!).host] ?? []),
          })} />
          <BasedField label="Client ID" value={clientID} onChange={(v) => { setClientID(v); setError(undefined); }} placeholder="….apps.googleusercontent.com" autoComplete="off" required disabled={busy} {...(problem ? { error: problem } : {})} />
          <BasedField label="Client secret" disabled={busy} type="password" value={clientSecret} onChange={setClientSecret} autoComplete="off" placeholder="GOCSPX-…" hint="Stored encrypted on this device and only sent to Google." />
        </>
      ) : null}
      {google && !managed && (hasClient || otherClient) && !signedIn ? <BasedButton variant="ghost" label={otherClient ? "Close manual setup" : "Use a different Google client"} disabled={busy}
        onClick={() => { setOtherClient(!otherClient); setClientID(""); setClientSecret(""); setError(undefined); }} /> : null}
      {signedIn ? null : <ShareCheck share={share} disabled={busy} then={google && !serverDrive ? "Google Drive still signs in on each device." : "Your agents can use it once you let them."} />}
      {error ? <p className="t-desc conn-error" role="alert" data-testid="connection-error">{error}</p> : null}
    </ConnectionForm>
  );
}

function ToolEdit({ rt, c, onDone }: { rt: McpRuntime; c: Connection; onDone(message?: string): void }) {
  const runtime = useSyncExternalStore(rt.subscribe, rt.getState);
  const current = runtime.connections.find(row => row.id === c.id);
  const [name, setName] = useState(c.name);
  const [url, setURL] = useState(c.data.url ?? "");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const save = () => {
    setBusy(true); setError(undefined);
    rt.update(c.id, { name: name.trim(), ...(c.data.transport === "http" ? { url: url.trim() } : {}) }, token).then(() => onDone(`Saved ${name.trim()}.`), (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <ConnectionForm submit="Save" busy={busy} disabled={!name.trim()} onSubmit={save}>
      <p className="t-desc" data-testid="mcp-access">
        {c.data.transport === "http" ? "Remote MCP server" : "Local MCP process"} · {current ? toolAccess(runtime.status[c.id], current.data.enabled, current.data.exposeToAgents, current.data.catalogID === "google-drive" ? rt.serverDrive(c.id) : undefined) : "Disconnected"}
        {c.data.transport === "http" && c.data.auth === "oauth" && c.data.url ? " · " + hostOf(c.data.url) : ""}
      </p>
      <BasedField label="Name" value={name} onChange={setName} required disabled={busy} {...(error ? { error } : {})} />
      {c.data.transport === "http" && c.data.auth !== "oauth" ? <BasedField label="Server address" type="url" value={url} onChange={setURL} autoComplete="off" required disabled={busy} /> : null}
      {c.data.transport === "http" && c.data.auth !== "oauth" ? <BasedField label="Token" type="password" value={token} onChange={setToken} autoComplete="off" disabled={busy} placeholder={c.data.secretRef ? "Saved. Enter a new token to replace it" : "Optional"} /> : null}
    </ConnectionForm>
  );
}

const toolSource = (client: StoreClient): ConnectionSource => {
  const rt = mcpRuntime(client);
  const item = (c: Connection): ConnectionItem => {
    const state = toolState(c.data.enabled, rt.getState().status[c.id], c.data.exposeToAgents, c.data.service !== undefined);
    return {
      ...(c.data.catalogID && c.data.url === catalog(c.data.catalogID)?.url ? { offerID: "tool:" + c.data.catalogID } : {}),
      id: `tool:${c.id}`, group: "tools", name: c.name, icon: c.data.service ? OWN_ICON[c.data.service] : iconFor(catalog(c.data.catalogID)), ...state,
      ...(c.data.url ?? c.data.command ? { detail: [c.data.url ? hostOf(c.data.url) : c.data.command!, c.data.computer ? `on ${c.data.computer}` : ""].filter(Boolean).join(" · ") } : {}),
      actions: [
        ...(c.data.enabled
          ? [
            rt.getState().status[c.id]?.signIn
              ? { id: "reconnect", label: "Sign in again", waits: true, run: async (signal?: AbortSignal) => {
                const everywhere = rt.getState().status[c.id]?.place === "everywhere";
                const shared = sharedAccounts();
                const remote = shared.find(c);
                const entry = catalog(c.data.catalogID);
                const managedApp = entry?.ownApp && entry.url === c.data.url && shared.getState().appSignIns?.includes(entry.id);
                if (everywhere && remote?.auth === "oauth" && (managedApp || (trustedGoogleService(c) && shared.getState().googleWorkspace))) {
                  if (c.data.exposeToAgents) throw new Error("Choose “Use in chat only” before signing in again. You can allow agents afterward.");
                  const cancel = signal ?? new AbortController().signal;
                  const serverLogin = { signal: cancel, authorize: serverAuthorization };
                  if (managedApp) await shared.signInApp(entry.id, async () => c.id, serverLogin);
                  else await shared.signInGoogle(async () => [{ id: c.id, service: c.data.catalogID! }], serverLogin);
                } else {
                  const popup = reserveSignInWindow();
                  try { await signIn(c, { ...(signal ? { signal } : {}), ...(popup ? { popup } : {}) }); }
                  finally { popup?.close(); }
                  if (everywhere) await rt.share(c.id);
                }
                await rt.verify(c.id);
              } }
              : { id: "reconnect", label: state.state === "reconnect" ? "Reconnect" : "Test connection", run: async () => { await rt.verify(c.id); } },
            { id: "pause", label: "Pause", run: () => rt.update(c.id, { enabled: false }) },
          ]
          : [{ id: "resume", label: "Resume", run: () => rt.update(c.id, { enabled: true }) }]),
        c.data.exposeToAgents
          ? { id: "chat-only", label: "Use in chat only", run: () => rt.update(c.id, { exposeToAgents: false }) }
          : { id: "agents", label: "Let agents use it", run: () => rt.update(c.id, { exposeToAgents: true }) },
        ...(rt.getState().status[c.id]?.place === "device" && !rt.getState().status[c.id]?.signIn && rt.canShare(c) ? [{ id: "share", label: SHARE_LABEL, run: () => rt.share(c.id) }] : []),
        { id: "remove", label: "Remove", danger: true, confirm: c.data.service ? `Based forgets ${c.name} and its sign-in on all your devices. The service itself does not change.` : c.data.auth === "oauth" ? `Based signs out of ${c.name} on all your devices. Agents can no longer use its tools.` : "Based forgets the server and its token on all your devices. Agents can no longer use its tools.", run: () => rt.remove(c.id) },
      ],
      Edit: (p) => (c.data.service ? <OwnServiceEdit rt={rt} c={c} {...p} /> : <ToolEdit rt={rt} c={c} {...p} />),
    };
  };
  const drive = googleServices.find((g) => g.id === "google-drive" && catalogUsable(g, { stdio: false, oauth: true }));
  return sourceOf("tools", rt.subscribe, {
    items: () => rt.getState().connections.map(item),
    offers: () => [
      // Googles Werkzeuge als ein Eintrag (Name und Text: ./providers.ts). Die einzelnen bleiben für „MCP servers“ und
      // Sprünge aus anderen Bereichen (Drive → „Connect Google Drive“) und tragen `bundle`.
      ...(drive ? [{ id: GOOGLE_WORKSPACE, group: "tools", name: "Google Workspace tools", purpose: "Drive, Docs, Sheets, Slides, Calendar, Gmail and Tasks as tools for chat and agents.", icon: "drive", access: "write", how: "Sign in with Google",
        Form: (p) => <OAuthForm rt={rt} entry={drive} {...p} /> } satisfies ConnectionOffer] : []),
      ...MCP_CATALOG.filter((e) => catalogUsable(e, { stdio: false, oauth: true })).map((e): ConnectionOffer => ({
        ...(drive && googleServices.some((g) => g.id === e.id) ? { bundle: GOOGLE_WORKSPACE } : {}),
        id: `tool:${e.id}`, group: "tools", name: e.name, purpose: e.purpose, icon: iconFor(e), category: e.category, access: e.access,
        how: e.ownApp && !sharedAccounts().getState().appSignIns?.includes(e.id) ? "One-time setup" : e.auth === "oauth" ? `Sign in with ${e.oauthClient === "google" ? "Google" : e.vendor ?? e.name}` : e.auth === "token" ? "Access token" : "No sign-in",
        keywords: ["mcp", "tools", "agent", ...(e.keywords ?? [])],
        Form: (p) => (e.auth === "oauth" ? <OAuthForm rt={rt} entry={e} {...p} /> : <ToolForm rt={rt} entry={e} {...p} />),
      })),
      { id: "tool:own", group: "tools", category: OWN_CATEGORY, name: "Your own service", purpose: "An app you host yourself, a device in your home network or a program on your Mac. Based finds out what it can do.", icon: "terminal", access: "write", how: "Address and sign-in",
        keywords: ["own", "self-hosted", "selfhosted", "local", "localhost", "home", "server", "nas", "api", "rest", "openapi", "swagger", "docker", "home assistant", "n8n", "program", "command", "stdio", "mcp", "webhook"], Form: (p) => <OwnServiceForm rt={rt} {...p} /> },
      { id: "tool:custom", group: "tools", category: OWN_CATEGORY, name: "Custom MCP server", purpose: "Connect any MCP server by its address.", icon: "link", how: "Address and token", keywords: ["mcp", "tools", "agent", "url", "server", "own"], Form: (p) => <ToolForm rt={rt} {...p} /> },
    ],
    refresh: () => void rt.refresh().catch(() => undefined),
  });
};

const catalog = (id: string | undefined) => MCP_CATALOG.find((e) => e.id === id);
const OWN_ICON: Record<NonNullable<Connection["data"]["service"]>, IconName> = { api: "link", mcp: "link", program: "terminal" };
const ICONS: Record<string, IconName> = { "google-drive": "drive", "google-docs": "page", "google-sheets": "database", "google-slides": "board", "google-gmail": "mail", "google-calendar": "calendar", "google-tasks": "tasks", notion: "page", airtable: "database", granola: "mic", fireflies: "mic", github: "terminal", linear: "tasks", sentry: "flag", stripe: "buildings", attio: "buildings", hubspot: "buildings", paypal: "buildings", canva: "palette", miro: "board", webflow: "page", atlassian: "tasks", asana: "tasks", clickup: "tasks", monday: "tasks", todoist: "tasks", gitlab: "branch", dropbox: "drive", box: "drive",  filesystem: "folder" };
const iconFor = (e: CatalogEntry | undefined): IconName => (e && ICONS[e.id]) || "link";
/** Reihenfolge der Abschnitte im Marktplatz. */
export const OWN_CATEGORY = "Your own services";
export const MARKET_ORDER: readonly string[] = [OWN_CATEGORY, ...CATALOG_CATEGORIES];

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return "Unknown server"; } };

// MARK: KI-Anbieter

function ProviderForm({ config, kind, onDone, onCancel }: { config: AiConfig; kind: ProviderKind; onDone(message?: string): void; onCancel?: () => void }) {
  const info = providerInfo(kind);
  const state = config.getState();
  const p = state.settings.providers[kind];
  if (info.viaServer) {
    return (
      <div className="conn-form">
        <p className="t-desc">{info.hint}</p>
        {kind === "claude" ? <ClaudePlanPanel config={config} on={p.models.length > 0} /> : <ChatGPTPanel config={config} on={p.models.length > 0} />}
        <div className="conn-form-actions"><BasedButton label="Done" variant="ghost" onClick={() => onDone()} /></div>
      </div>
    );
  }
  return <ProviderEditor config={config} kind={kind} onDone={onDone} onCancel={onCancel} />;
}

const modelSource = (): ConnectionSource => {
  const config = aiConfig();
  const like = (kind: ProviderKind) => {
    const info = providerInfo(kind);
    const s = config.getState();
    // Von einem anderen Gerät abgelegt: Adresse und Modelle kommen vom Server.
    const shared = config.sharedKey(kind), here = s.hasKey[kind] || !shared;
    return { needsKey: info.needsKey, viaServer: info.viaServer, hasKey: s.hasKey[kind] || Boolean(shared), active: config.activeModel()?.kind === kind,
      baseURL: (here ? s.settings.providers[kind].baseURL : shared?.baseURL) || info.defaultBaseURL, models: here || !shared ? s.settings.providers[kind].models : shared.models };
  };
  const remove = async (kind: ProviderKind) => {
    if (kind === "claude") return config.setClaudePlan(false);
    if (kind === "chatgpt") return config.setChatGPT(false);
    if (config.sharedKey(kind)) await config.unshareKey(kind);
    config.setProvider(kind, { models: [] });
    await config.setKey(kind, undefined);
  };
  return sourceOf("models", (fn) => { const off = [config.subscribe(fn), sharedAccounts().subscribe(fn)]; return () => off.forEach((f) => f()); }, {
    items: () => PROVIDERS.filter((x) => providerListed(like(x.kind))).map((x): ConnectionItem => {
      const l = like(x.kind);
      const base = providerState(l);
      // Schlüssel am Gerät: sagen, ob die Agenten am Server denselben Anbieter haben (K3).
      const canShare = !x.viaServer && config.canShareKey(x.kind, l.baseURL);
      const place = x.viaServer ? undefined : config.sharedKey(x.kind) ? "everywhere" : canShare ? "device" : undefined;
      const reach = !x.viaServer && base.state === "configured" ? keyReach(x.kind, config.providers(), place) : undefined;
      const state = reach ? { ...base, stateText: [base.stateText, reach].filter(Boolean).join(" · ") } : base;
      const first = config.models().find((m) => m.kind === x.kind && m.usable);
      return {
        id: `model:${x.kind}`, group: "models", name: x.name, icon: "model", ...state,
        detail: x.viaServer ? (x.kind === "claude" ? "Claude Code" : "Codex") : hostOf(l.baseURL),
        actions: [
          ...(first && !l.active ? [{ id: "use", label: "Use in chat", run: () => config.setModel(first.ref) }] : []),
          ...(place === "device" && base.state === "configured" ? [{ id: "share", label: SHARE_LABEL, run: () => config.shareKey(x.kind) }] : []),
          { id: "remove", label: "Remove", danger: true, confirm: x.viaServer ? `Based stops using ${x.name}. Your login in the CLI stays as it is.` : `Based forgets the key and the models of ${x.name}${place === "everywhere" ? " on all your devices and your server" : ""}.`, run: () => remove(x.kind) },
        ],
        Edit: (p) => <ProviderForm config={config} kind={x.kind} {...p} />,
      };
    }),
    offers: () => PROVIDERS.filter((x) => !providerListed(like(x.kind))).map((x): ConnectionOffer => ({
      id: `model:${x.kind}`, group: "models", name: x.name, icon: "model",
      purpose: x.kind === "claude" ? "Your Claude subscription through Claude Code." : x.kind === "chatgpt" ? "Your ChatGPT plan through the Codex CLI." : x.hint.replace(/[.\s]+$/, "") + ".",
      keywords: ["ai", "model", "api key", "llm", ...(x.kind === "anthropic" || x.kind === "claude" ? ["claude"] : []), ...(x.kind === "openai" || x.kind === "chatgpt" ? ["gpt", "codex"] : []), ...(x.kind === "compatible" ? ["openrouter", "lm studio", "mistral", "gemini", "groq"] : []), ...(x.kind === "openrouter" ? ["claude", "gpt", "gemini", "sign in"] : []), ...(x.kind === "ollama" ? ["local"] : [])],
      Form: (p) => <ProviderForm config={config} kind={x.kind} {...p} />,
    })),
    refresh: () => void sharedAccounts().refresh().catch(() => undefined),
  });
};

const GmailForm = (p: { onDone(message?: string): void; onCancel(): void }) => <AddMailConnection google {...p} />;

const MAIL_HOSTS: readonly [RegExp, string][] = [[/(^|\.)infomaniak\.com$/i, "mail:infomaniak"], [/(^|\.)fastmail\.com$/i, "account:fastmail"]];
/** Mail-Zeile → Angebot ihres Anbieters (Logo, „schon verbunden“ im Marktplatz), nach dem IMAP-Server des Kontos. */
export function mailOfferFor(host: string | undefined): string | undefined {
  return host ? MAIL_HOSTS.find(([pattern]) => pattern.test(host))?.[1] : undefined;
}
function mailProvider(item: ConnectionItem): ConnectionItem {
  const account = mailStore().getState().accounts.find((a) => `mail:${a.id}` === item.id);
  // iCloud, Fastmail und Gmail: „Connected“ gilt nur für die Mail, solange der Kalender derselben Anmeldung fehlt.
  const missing = account && account.auth !== "google" ? missingCalendar(account.imap?.host, [account.email, account.user]) : undefined;
  const google = account?.auth === "google" && googleCalendarMissing(account.id);
  return {
    ...item,
    // Ohne bekannten Anbieter: das allgemeine Angebot („Other email account“).
    offerID: item.offerID ?? mailOfferFor(account?.imap?.host) ?? "mail",
    detail: ["Mail", item.detail].filter(Boolean).join(" · "),
    ...(account && (missing || google) ? {
      finishInEdit: "Connect calendar",
      ...(missing ? { stateText: [item.stateText, "Calendar not connected for this login"].filter(Boolean).join(" · ") } : {}),
      Finish: ({ onDone }: { onDone(message?: string): void }) => missing ? <CalDavForm preset="other"
        linked={{ ...missing, login: account.user.includes("@") ? account.user : account.email }}
        onDone={onDone} onCancel={() => onDone()} /> : <GoogleCalendarForm mailbox={account.id} onDone={onDone} onCancel={() => onDone()} />,
    } : {}),
  };
}

let registered = false;
/** Die eingebauten Quellen anmelden (einmal je App; die MCP-Laufzeit braucht den Store-Client). */
export function registerBuiltinConnections(client: StoreClient): void {
  if (registered) return;
  registered = true;
  // Ein Konto je Anbieter (Etappe 2): iCloud und Fastmail mit einer Anmeldung für Mail und Kalender
  registerConnectionSource(accountConnectionSource());
  const contacts = contactsConnectionSource();
  registerConnectionSource(contacts);
  registerConnectionSource(calendarSource());
  // Kalender mit Schreibrecht (iCloud, CalDAV) über den Based-Server: apps/web/src/calendar/caldav.tsx
  const calendars = caldavConnectionSource();
  registerConnectionSource({ ...calendars, items: () => calendars.items().map(contacts.withSharedContacts) });
  registerConnectionSource(toolSource(client));
  // GitHub an Aufgaben (Token am Based-Server): ./githubSource.tsx
  registerConnectionSource(githubSourceFor(client));
  registerConnectionSource(modelSource());
  // Mail-Konten (IMAP/SMTP über den Based-Server): apps/web/src/mail/connectionSource.ts
  registerConnectionSource({ ...mailConnectionSource,
    items: () => mailConnectionSource.items().map(mailProvider).map(contacts.withSharedContacts),
    // Gmail ist ein eigenes Angebot (vorher nur im Menü „Google“ und versteckt hinter „Email (IMAP)“): dieselbe
    // Anmeldung am Server wie bisher, nur auffindbar. Kennung wie an den bestehenden Gmail-Zeilen (`mail:google`).
    offers: () => [{ id: "mail:google", group: "accounts", name: "Gmail", purpose: "Read, answer and send your Gmail in Mail.", icon: "mail", Form: GmailForm }, ...mailConnectionSource.offers()] });
}
