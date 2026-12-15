// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die drei eingebauten Quellen der Verbindungen-Seite: Kalender (calendar/store.ts), Werkzeuge für Agenten
// (MCP, chat/mcp.ts) und KI-Anbieter (chat/aiConfig.ts). Hier steht nur die Abbildung auf Zeilen und die Formulare;
// gespeichert und verbunden wird in den Bereichen selbst. Geheimnisse (Kalender-Adresse, Token, Schlüssel) gehen in
// die verschlüsselte Ablage des Geräts und stehen nie in einer Zeile.
import { CATALOG_CATEGORIES, catalogUsable, connectionFromCatalog, MCP_CATALOG, validateConnection, type CatalogEntry, type Connection } from "@based/brain";
import { BasedButton, BasedField, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useState, type ReactNode } from "react";
import { calendarStore, type CalendarInfo } from "../calendar/store.js";
import { ChatGPTPanel, ClaudePlanPanel } from "../chat/AiSettingsSection.js";
import { aiConfig, parseModelList, PROVIDERS, providerInfo, type AiConfig, type ProviderKind } from "../chat/aiConfig.js";
import { mcpRuntime, type McpRuntime } from "../chat/mcp.js";
import { relative } from "../shell/format.js";
import type { IconName } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { CALENDAR_KINDS, calendarState, providerListed, providerState, toolState, type CalendarKind } from "./model.js";
import { mailConnectionSource } from "../mail/connectionSource.js";
import { accountConnectionSource } from "./accountSource.js";
import { googleClient, googleClientProblem, signIn } from "./oauth.js";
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
      {children}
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
  const [signedIn, setSignedIn] = useState<Connection>();
  const provider = google ? "Google" : entry.name;
  const go = () => {
    setBusy(true); setError(undefined);
    (async () => {
      if (signedIn) {
        await rt.verify(signedIn.id);
        return signedIn.name;
      }
      if (needClient) await googleClient.set({ client_id: clientID, client_secret: clientSecret });
      const c = await rt.add(connectionFromCatalog(entry));
      try {
        await signIn(c);
      } catch (e) {
        await rt.remove(c.id).catch(() => undefined);
        throw e;
      }
      setSignedIn(c);
      await rt.verify(c.id);
      return c.name;
    })().then((name) => onDone(`Connected ${name}.`), (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <ConnectionForm submit={signedIn ? (busy ? "Testing connection…" : "Test again") : busy ? "Waiting for the sign-in…" : `Sign in with ${provider}`} busy={busy} disabled={(google && hasClient === undefined) || (needClient && (!clientID.trim() || Boolean(problem)))} onSubmit={go} onCancel={onCancel}>
      <p className="t-desc">
        {entry.purpose} {entry.access === "write" ? "Based's AI can read and make changes there; changes ask you first unless you let Based work freely." : "Based's AI can read there."}
        {" "}A {provider} window opens to sign in. The sign-in stays encrypted on this device. Only chat has access until you choose “Let agents use it”.
      </p>
      {needClient && !signedIn ? (
        <>
          <p className="t-desc" data-testid="google-client-hint">
            Google needs your own sign-in client once. In Google Cloud, create an OAuth client for an AI agent (personal mode is enough), then paste its ID and secret here. Based uses it for all Google connections.{" "}
            <a href={GOOGLE_SETUP} target="_blank" rel="noreferrer">How to create it</a>
          </p>
          <BasedField label="Client ID" value={clientID} onChange={(v) => { setClientID(v); setError(undefined); }} placeholder="….apps.googleusercontent.com" autoComplete="off" autoFocus required {...(problem ? { error: problem } : {})} />
          <BasedField label="Client secret" type="password" value={clientSecret} onChange={setClientSecret} autoComplete="off" placeholder="GOCSPX-…" hint="Stored encrypted on this device and only sent to Google." />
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
  const hasKey = state.hasKey[kind];
  const [key, setKey] = useState("");
  const [baseURL, setBaseURL] = useState(p.baseURL);
  const [models, setModels] = useState(p.models.join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const list = parseModelList(models);
  const save = () => {
    setBusy(true); setError(undefined);
    (async () => {
      config.setProvider(kind, { models: list, baseURL: baseURL.trim() });
      if (key.trim()) await config.setKey(kind, key);
      if (!config.models().some((m) => m.ref === config.getState().settings.model && m.usable)) config.setModel(`${kind}/${list[0]}`);
    })().then(() => onDone(`${info.name} settings saved.`), (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  if (info.viaServer) {
    return (
      <div className="conn-form">
        <p className="t-desc">{info.hint}</p>
        {kind === "claude" ? <ClaudePlanPanel config={config} on={p.models.length > 0} /> : <ChatGPTPanel config={config} on={p.models.length > 0} />}
        <div className="conn-form-actions"><BasedButton label="Done" variant="ghost" onClick={() => onDone()} /></div>
      </div>
    );
  }
  return (
    <ConnectionForm submit="Save" busy={busy} disabled={(info.needsKey && !hasKey && !key.trim()) || !baseURL.trim() || list.length === 0} onSubmit={save} onCancel={onCancel}>
      <p className="t-desc">{info.hint}. Keys are stored encrypted on this device and only sent to this provider, when you send a message.</p>
      {info.needsKey || info.optionalKey ? (
        <BasedField label="API key" type="password" value={key} onChange={(v) => { setKey(v); setError(undefined); }} autoComplete="off" autoFocus
          placeholder={hasKey ? "Saved. Enter a new key to replace it" : info.optionalKey ? "Optional" : "Paste your key"} {...(error ? { error } : {})} />
      ) : null}
      <BasedField label="Server" type="url" value={baseURL} onChange={setBaseURL} placeholder="https://…" autoComplete="off" required />
      <BasedTextArea label="Models" value={models} onChange={setModels} rows={2} placeholder={info.modelsPlaceholder} hint="The first one is used unless you pick another in the chat." required />
    </ConnectionForm>
  );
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
      keywords: ["ai", "model", "api key", "llm", ...(x.kind === "anthropic" || x.kind === "claude" ? ["claude"] : []), ...(x.kind === "openai" || x.kind === "chatgpt" ? ["gpt", "codex"] : []), ...(x.kind === "compatible" ? ["openrouter", "lm studio", "mistral", "gemini", "groq"] : []), ...(x.kind === "ollama" ? ["local"] : [])],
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
  registerConnectionSource(calendarSource());
  // Kalender mit Schreibrecht (iCloud, CalDAV) über den Based-Server: apps/web/src/calendar/caldav.tsx
  registerConnectionSource(caldavConnectionSource());
  registerConnectionSource(toolSource(client));
  registerConnectionSource(modelSource());
  // Mail-Konten (IMAP/SMTP über den Based-Server): apps/web/src/mail/connectionSource.ts
  registerConnectionSource(mailConnectionSource);
}
