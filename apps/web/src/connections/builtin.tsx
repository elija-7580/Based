// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die drei eingebauten Quellen der Verbindungen-Seite: Kalender (calendar/store.ts), Werkzeuge für Agenten
// (MCP, chat/mcp.ts) und KI-Anbieter (chat/aiConfig.ts). Hier steht nur die Abbildung auf Zeilen und die Formulare;
// gespeichert und verbunden wird in den Bereichen selbst. Geheimnisse (Kalender-Adresse, Token, Schlüssel) gehen in
// die verschlüsselte Ablage des Geräts und stehen nie in einer Zeile.
import { githubSourceFor } from "./githubSource.js";
import { CATALOG_CATEGORIES, catalogUsable, connectionFromCatalog, MCP_CATALOG, validateConnection, type CatalogEntry, type Connection } from "@based/brain";
import { BasedButton, BasedCheck, BasedField } from "@based/ui/astryx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { calendarStore, type CalendarInfo } from "../calendar/store.js";
import { ChatGPTPanel, ClaudePlanPanel } from "../chat/AiSettingsSection.js";
import { ProviderEditor } from "../chat/ProviderEditor.js";
import { aiConfig, PROVIDERS, providerInfo, type AiConfig, type ProviderKind } from "../chat/aiConfig.js";
import { mcpRuntime, type McpRuntime } from "../chat/mcp.js";
import { connectGoogleServices, googlePermissions, googleServices, googleToolStatus } from "./googleWorkspace.js";
import { secretVault } from "../shell/storage.js";
import { relative } from "../shell/format.js";
import type { IconName } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { CALENDAR_KINDS, calendarState, providerListed, providerState, toolState, type CalendarKind } from "./model.js";
import { mailConnectionSource } from "../mail/connectionSource.js";
import { contactsConnectionSource } from "./contactSource.js";
import { accountConnectionSource } from "./accountSource.js";
import { googleClient, googleClientProblem, reserveSignInWindow, signIn } from "./oauth.js";
import { caldavConnectionSource } from "../calendar/caldav.js";
import { registerConnectionSource, type ConnectionItem, type ConnectionOffer, type ConnectionSource } from "./sources.js";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Quelle über einem Store mit `subscribe`: zählt die Stände mit. */
function sourceOf(id: string, subscribe: (fn: () => void) => () => void, rest: Pick<ConnectionSource, "items" | "offers" | "refresh">): ConnectionSource {
  let version = 0;
  return { id, subscribe: (fn) => subscribe(() => { version++; fn(); }), getVersion: () => version, ...rest };
}

/** Formular im Dialog: Felder untereinander, Aktionen rechts unten, die primäre zuletzt. */
export function ConnectionForm({ children, submit, busy = false, disabled = false, onSubmit, onCancel, cancel = "Cancel" }: { children: ReactNode; submit: string; busy?: boolean; disabled?: boolean; onSubmit: () => void; onCancel?: (() => void) | undefined; cancel?: string }) {
  return (
    <form className="conn-form" onSubmit={(e) => { e.preventDefault(); if (!busy && !disabled) onSubmit(); }}>
      <div className="conn-fields">{children}</div>
      <div className="conn-form-actions">
        {onCancel ? <BasedButton label={cancel} variant="ghost" onClick={onCancel} disabled={busy} /> : null}
        <BasedButton type="submit" label={submit} variant="primary" busy={busy} disabled={disabled} />
      </div>
    </form>
  );
}

// MARK: Kalender

function CalendarForm({ kind, onDone, onCancel }: { kind: CalendarKind; onDone(message?: string): void; onCancel(): void }) {
  const [url, setURL] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const add = () => {
    setBusy(true); setError(undefined);
    calendarStore().add({ name, url }).then((c) => onDone(`Connected ${c.name}. Its events show on Home.`), (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <ConnectionForm submit="Connect calendar" busy={busy} disabled={!url.trim()} onSubmit={add} onCancel={onCancel}>
      <p className="t-desc">{kind.steps} Based only reads the calendar. The link is stored encrypted on this device and is not synced.</p>
      <BasedField label="Calendar link" type="url" value={url} onChange={(v) => { setURL(v); setError(undefined); }} placeholder={kind.placeholder} autoComplete="off" autoFocus {...(error ? { error } : {})} />
      <BasedField label="Name" value={name} onChange={setName} placeholder="Optional, for example Work" />
    </ConnectionForm>
  );
}

function calendarItem(c: CalendarInfo): ConnectionItem {
  const store = calendarStore();
  return {
    id: `calendar:${c.id}`, group: "accounts", name: c.name, detail: c.host, icon: "calendar",
    ...calendarState(c, (ms) => relative(new Date(ms))),
    actions: [
      ...(c.paused ? [{ id: "resume", label: "Resume", run: () => store.setPaused(c.id, false) }] : [
        { id: "reconnect", label: "Update now", run: () => store.refresh(true) },
        { id: "pause", label: "Pause", run: () => store.setPaused(c.id, true) },
      ]),
      { id: "remove", label: "Remove", danger: true, confirm: "Based forgets the link and stops showing these events. The calendar itself does not change.", run: () => store.remove(c.id) },
    ],
  };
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

function ToolForm({ rt, entry, onDone, onCancel }: { rt: McpRuntime; entry?: CatalogEntry | undefined; onDone(message?: string): void; onCancel(): void }) {
  const [name, setName] = useState(entry?.name ?? "");
  const [url, setURL] = useState(entry?.url ?? "");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const problem = name.trim() && url.trim() ? validateConnection({ name, transport: "http", url }) : undefined;
  const add = () => {
    setBusy(true); setError(undefined);
    const input = entry ? { ...connectionFromCatalog(entry), name: name.trim() } : { name: name.trim(), transport: "http" as const, url: url.trim() };
    rt.add(input, token).then((c) => onDone(`Added ${c.name}.`), (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <ConnectionForm submit="Connect" busy={busy} disabled={!name.trim() || !url.trim() || Boolean(problem) || (entry?.auth === "token" && !token.trim())} onSubmit={add} onCancel={onCancel}>
      <p className="t-desc">
        {entry ? `${entry.purpose} ` : "Any MCP server with a Streamable HTTP address. "}
        Tools are available in chat. Choose “Let agents use it” in Connections to share them with agents.
      </p>
      <BasedField label="Name" value={name} onChange={setName} placeholder="For example Tracker" required {...(entry ? {} : { autoFocus: true })} />
      {entry ? null : <BasedField label="Server address" type="url" value={url} onChange={setURL} placeholder="https://…/mcp" autoComplete="off" required {...(problem ? { error: problem } : {})} />}
      <BasedField label="Token" type="password" value={token} onChange={(v) => { setToken(v); setError(undefined); }} autoComplete="off" {...(entry ? { autoFocus: true } : {})}
        placeholder={entry?.auth === "token" ? "Paste your access token" : "Optional"} {...(error ? { error } : {})}
        hint={entry?.auth === "token" ? `Create a personal access token for ${entry.name}. It is stored encrypted on this device and only sent to ${entry.name}.` : "Sent as “Authorization: Bearer …”. Stored encrypted on this device."} />
    </ConnectionForm>
  );
}

const GOOGLE_SETUP = "https://developers.google.com/workspace/guides/configure-mcp-servers";

/**
 * Verbinden per Anmeldung im Browser. Google braucht einmal den eigenen OAuth-Client (Kennung und Geheimnis, nur im
 * verschlüsselten Gerätespeicher); alle anderen registrieren Based beim ersten Mal selbst.
 */
function OAuthForm({ rt, entry, onDone, onCancel }: { rt: McpRuntime; entry: CatalogEntry; onDone(message?: string): void; onCancel(): void }) {
  const google = entry.oauthClient === "google";
  const [hasClient, setHasClient] = useState<boolean>();
  const [clientID, setClientID] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { if (google) void googleClient.get().then((c) => setHasClient(Boolean(c))); }, [google]);
  const needClient = google && hasClient === false;
  const problem = needClient ? googleClientProblem(clientID) : undefined;
  const [signedIn, setSignedIn] = useState<Connection[]>();
  // Snapshot once. The runtime publishes provisional records during sign-in.
  const [existing] = useState(() => googleToolStatus(rt.getState()));
  const [another, setAnother] = useState(false);
  const [selected, setSelected] = useState<string[]>(() => existing.has(entry.id) ? [] : [entry.id]);
  const choices = googleServices.filter(s => another || !existing.has(s.id));
  const allSelected = choices.length > 0 && choices.every(s => selected.includes(s.id));
  const provider = google ? "Google" : entry.name;
  const running = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => running.current?.abort(), []);
  const go = () => {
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
        popup = reserveSignInWindow();
        if (needClient) await googleClient.set({ client_id: clientID, client_secret: clientSecret });
        if (google) pending = await connectGoogleServices(rt, selected, login, secretVault());
        else {
          const c = await rt.add(connectionFromCatalog(entry));
          try { await login(c); }
          catch (e) {
            await rt.remove(c.id).catch(() => undefined);
            throw e;
          }
          pending = [c];
        }
        close();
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
      if (!abort.signal.aborted) onDone(`Connected ${name}.`);
    }, (e: unknown) => {
      if (!abort.signal.aborted) { setBusy(false); setError(message(e)); }
    }).finally(close);
  };
  return (
    <ConnectionForm submit={signedIn ? (busy ? "Testing connection…" : "Test again") : busy ? "Waiting for the sign-in…" : `Sign in with ${provider}`} busy={busy} disabled={(google && (hasClient === undefined || !selected.length)) || (needClient && (!clientID.trim() || Boolean(problem)))} onSubmit={go} onCancel={onCancel}>
      {google ? signedIn ? <p className="t-desc" role="status">
        Google sign-in complete. {busy ? "Checking your tools…" : "Test again checks only the tools below. No new sign-in."}
      </p> : <>
        <div className="conn-google-summary">
          <strong aria-live="polite">{selected.length ? "1 sign-in" : "No sign-in yet"} · {selected.length} of {googleServices.length} selected</strong>
          {choices.length ? <BasedButton variant="ghost" label={allSelected ? "Clear selection" : existing.size && !another ? "Select missing" : "Select all"}
            disabled={busy} onClick={() => setSelected(allSelected ? [] : choices.map(c => c.id))} /> : null}
        </div>
        <p className="t-desc">Chat only on this device. To share a tool with agents later, choose Manage → Let agents use it. No extra sign-in.</p>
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
        <p className="t-desc">This sign-in stays encrypted on this device. Gmail sync and Google Contacts can share one separate server sign-in.</p>
      </> : <p className="t-desc">
        {entry.purpose} {entry.access === "write" ? "Based's AI can read and make changes there. Changes ask you first unless you let Based work freely." : "Based's AI can read there."}
        {" "}Only chat has access until you choose “Let agents use it”. Your sign-in stays encrypted on this device.
      </p>}
      {needClient && !signedIn ? (
        <>
          <p className="t-desc" data-testid="google-client-hint">
            One-time setup for Workspace tools. Create a Google Cloud OAuth client for an AI agent.{" "}
            <a href={GOOGLE_SETUP} target="_blank" rel="noreferrer">How to create it</a>
          </p>
          <BasedField label="Client ID" value={clientID} onChange={(v) => { setClientID(v); setError(undefined); }} placeholder="….apps.googleusercontent.com" autoComplete="off" required disabled={busy} {...(problem ? { error: problem } : {})} />
          <BasedField label="Client secret" disabled={busy} type="password" value={clientSecret} onChange={setClientSecret} autoComplete="off" placeholder="GOCSPX-…" hint="Stored encrypted on this device and only sent to Google." />
        </>
      ) : null}
      {error ? <p className="t-desc conn-error" role="alert" data-testid="connection-error">{error}</p> : null}
    </ConnectionForm>
  );
}

function ToolEdit({ rt, c, onDone }: { rt: McpRuntime; c: Connection; onDone(message?: string): void }) {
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
        {c.data.transport === "http" ? "Remote MCP server" : "Local MCP process"} · {c.data.enabled ? c.data.exposeToAgents ? "Chat and permitted agents" : "Chat only" : "Paused"}
        {c.data.transport === "http" && c.data.auth === "oauth" && c.data.url ? " · " + hostOf(c.data.url) : ""}
      </p>
      <BasedField label="Name" value={name} onChange={setName} required {...(error ? { error } : {})} />
      {c.data.transport === "http" && c.data.auth !== "oauth" ? <BasedField label="Server address" type="url" value={url} onChange={setURL} autoComplete="off" required /> : null}
      {c.data.transport === "http" && c.data.auth !== "oauth" ? <BasedField label="Token" type="password" value={token} onChange={setToken} autoComplete="off" placeholder={c.data.secretRef ? "Saved. Enter a new token to replace it" : "Optional"} /> : null}
    </ConnectionForm>
  );
}

const toolSource = (client: StoreClient): ConnectionSource => {
  const rt = mcpRuntime(client);
  const item = (c: Connection): ConnectionItem => {
    const state = toolState(c.data.enabled, rt.getState().status[c.id], c.data.exposeToAgents);
    return {
      ...(c.data.catalogID && c.data.url === catalog(c.data.catalogID)?.url ? { offerID: "tool:" + c.data.catalogID } : {}),
      id: `tool:${c.id}`, group: "tools", name: c.name, icon: iconFor(catalog(c.data.catalogID)), ...state,
      ...(c.data.url ?? c.data.command ? { detail: c.data.url ? hostOf(c.data.url) : c.data.command! } : {}),
      actions: [
        ...(c.data.enabled
          ? [
            rt.getState().status[c.id]?.signIn
              ? { id: "reconnect", label: "Sign in again", run: async () => { await signIn(c); await rt.verify(c.id); } }
              : { id: "reconnect", label: state.state === "reconnect" ? "Reconnect" : "Test connection", run: async () => { await rt.verify(c.id); } },
            { id: "pause", label: "Pause", run: () => rt.update(c.id, { enabled: false }) },
          ]
          : [{ id: "resume", label: "Resume", run: () => rt.update(c.id, { enabled: true }) }]),
        c.data.exposeToAgents
          ? { id: "chat-only", label: "Use in chat only", run: () => rt.update(c.id, { exposeToAgents: false }) }
          : { id: "agents", label: "Let agents use it", run: () => rt.update(c.id, { exposeToAgents: true }) },
        { id: "remove", label: "Remove", danger: true, confirm: c.data.auth === "oauth" ? `Based signs out of ${c.name} on this device. Agents can no longer use its tools.` : "Based forgets the server and its token. Agents can no longer use its tools.", run: () => rt.remove(c.id) },
      ],
      Edit: (p) => <ToolEdit rt={rt} c={c} {...p} />,
    };
  };
  return sourceOf("tools", rt.subscribe, {
    items: () => rt.getState().connections.map(item),
    offers: () => [
      ...MCP_CATALOG.filter((e) => catalogUsable(e, { stdio: false, oauth: true })).map((e): ConnectionOffer => ({
        id: `tool:${e.id}`, group: "tools", name: e.name, purpose: e.purpose, icon: iconFor(e), category: e.category, access: e.access,
        how: e.auth === "oauth" ? `Sign in with ${e.oauthClient === "google" ? "Google" : e.name}` : e.auth === "token" ? "Access token" : "No sign-in",
        keywords: ["mcp", "tools", "agent", ...(e.keywords ?? [])],
        Form: (p) => (e.auth === "oauth" ? <OAuthForm rt={rt} entry={e} {...p} /> : <ToolForm rt={rt} entry={e} {...p} />),
      })),
      { id: "tool:custom", group: "tools", name: "Custom MCP server", purpose: "Connect any MCP server by its address.", icon: "link", how: "Address and token", keywords: ["mcp", "tools", "agent", "url", "server", "own"], Form: (p) => <ToolForm rt={rt} {...p} /> },
    ],
    refresh: () => void rt.refresh().catch(() => undefined),
  });
};

const catalog = (id: string | undefined) => MCP_CATALOG.find((e) => e.id === id);
const ICONS: Record<string, IconName> = { "google-drive": "drive", "google-docs": "page", "google-sheets": "database", "google-slides": "board", "google-gmail": "mail", "google-calendar": "calendar", "google-tasks": "tasks", notion: "page", airtable: "database", granola: "mic", fireflies: "mic", github: "terminal", linear: "tasks", sentry: "flag", stripe: "buildings", attio: "buildings", canva: "palette", filesystem: "folder" };
const iconFor = (e: CatalogEntry | undefined): IconName => (e && ICONS[e.id]) || "link";
/** Reihenfolge der Abschnitte im Marktplatz. */
export const MARKET_ORDER: readonly string[] = CATALOG_CATEGORIES;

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
    return { needsKey: info.needsKey, viaServer: info.viaServer, hasKey: s.hasKey[kind], baseURL: s.settings.providers[kind].baseURL, models: s.settings.providers[kind].models, active: config.activeModel()?.kind === kind };
  };
  const remove = async (kind: ProviderKind) => {
    if (kind === "claude") return config.setClaudePlan(false);
    if (kind === "chatgpt") return config.setChatGPT(false);
    config.setProvider(kind, { models: [] });
    await config.setKey(kind, undefined);
  };
  return sourceOf("models", config.subscribe, {
    items: () => PROVIDERS.filter((x) => providerListed(like(x.kind))).map((x): ConnectionItem => {
      const l = like(x.kind);
      const state = providerState(l);
      const first = config.models().find((m) => m.kind === x.kind && m.usable);
      return {
        id: `model:${x.kind}`, group: "models", name: x.name, icon: "model", ...state,
        detail: x.viaServer ? (x.kind === "claude" ? "Claude Code" : "Codex") : hostOf(l.baseURL),
        actions: [
          ...(first && !l.active ? [{ id: "use", label: "Use in chat", run: () => config.setModel(first.ref) }] : []),
          { id: "remove", label: "Remove", danger: true, confirm: x.viaServer ? `Based stops using ${x.name}. Your login in the CLI stays as it is.` : `Based forgets the key and the models of ${x.name}.`, run: () => remove(x.kind) },
        ],
        Edit: (p) => <ProviderForm config={config} kind={x.kind} {...p} />,
      };
    }),
    offers: () => PROVIDERS.filter((x) => !providerListed(like(x.kind))).map((x): ConnectionOffer => ({
      id: `model:${x.kind}`, group: "models", name: x.name, icon: "model",
      purpose: x.kind === "claude" ? "Your Claude subscription through Claude Code." : x.kind === "chatgpt" ? "Your ChatGPT plan through the Codex CLI." : x.hint + ".",
      keywords: ["ai", "model", "api key", "llm", ...(x.kind === "anthropic" || x.kind === "claude" ? ["claude"] : []), ...(x.kind === "openai" || x.kind === "chatgpt" ? ["gpt", "codex"] : []), ...(x.kind === "compatible" ? ["openrouter", "lm studio", "mistral", "gemini", "groq"] : []), ...(x.kind === "openrouter" ? ["claude", "gpt", "gemini", "sign in"] : []), ...(x.kind === "ollama" ? ["local"] : [])],
      Form: (p) => <ProviderForm config={config} kind={x.kind} {...p} />,
    })),
  });
};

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
  registerConnectionSource({ ...mailConnectionSource, items: () => mailConnectionSource.items().map(contacts.withSharedContacts) });
}
