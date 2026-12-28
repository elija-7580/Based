// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-581: Einstellungen → System → „Connect AI apps“. Ein Dialog, zwei Ziele (Entscheidung Elija 18.11.):
// „This Mac“ (lokaler Server, der Client startet `based mcp`, kein Token in fremden Dateien) und „Server“ (Based Cloud
// oder eigener based-server, je Client ein eigenes widerrufbares Token). Der MCP ist auf beiden derselbe.
// Schnipsel und Regeln stehen in aiApps.ts (getestet).
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { guarded } from "../shell/ViewBoundary.js";
import { IdeaFiling } from "./IdeaFiling.js";
import { BasedCheck, BasedButton, BasedConfirm, BasedDialog, BasedSwitcher } from "@based/ui/astryx";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Group, Lines, Note, Row, Snippet } from "../screens/settings/parts.js";
import { registerSettingsSection, type SettingsSectionProps } from "../screens/settings/registry.js";
import { settingsPageVisible } from "../shell/beta.js";
import { relative } from "../shell/format.js";
import { syncConfig } from "../shell/storage.js";
import { AI_APP_CLIENTS, macSetup, ownMemoryOff, pasteTarget, serverSetup, serverTarget, tokenName, whereToPaste, type AIAppClient, type AIAppTarget } from "./aiApps.js";
import { localServer, PLACES } from "./localServer.js";
import { SemanticSearchSetup } from "./SemanticSearchSetup.js";

export interface ServerToken { scope?: "mcp"; id: string; name: string; createdAt: number; lastSeenAt?: number }

const TARGETS = [{ id: "mac", label: "This Mac" }, { id: "server", label: "Server" }] as const;

export async function serverCall<T>(target: { url: string; token: string }, method: "GET" | "POST" | "DELETE", route: string, body?: unknown): Promise<T> {
  const r = await fetch(`${target.url}${route}`, {
    method, redirect: "error", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${target.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (route === "/devices/mcp" && (r.status === 404 || r.status === 405)) throw new Error("Update your Based server to create MCP-only app tokens.");
  if (r.status === 403) throw new Error("This server only lets its owner add apps. Sign in with the owner token under Sync & server.");
  if (!r.ok) throw new Error(`The server answered ${r.status}. Check the connection under Sync & server.`);
  return (await r.json()) as T;
}

function copy(text: string): Promise<boolean> {
  return navigator.clipboard?.writeText(text).then(() => true, () => false) ?? Promise.resolve(false);
}

/** Adresse, unter der ein MCP-Client den Server erreicht (Streamable HTTP, `POST /mcp`; apps/server/src/app.ts). */
export function mcpEndpoint(url: string): string {
  return `${url.replace(/\/+$/, "")}/mcp`;
}

/**
 * BSD-630 (Elija 20.11.: „die Server-Adresse gehört kopierbar gemacht, dass lokale MCPs easy zu verbinden sind“):
 * eine Adresse in Mono, markierbar, daneben „Copy“; nach dem Kopieren steht kurz „Copied“ im Knopf.
 */
function CopyAddress({ label, hint, address, testID, serverURL }: { serverURL?: string; label: string; hint?: string; address: string; testID: string }) {
  const [copied, setCopied] = useState<boolean>();
  useEffect(() => {
    if (copied === undefined) return;
    const t = setTimeout(() => setCopied(undefined), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <Lines gap={1} testID={testID}>
      <Row label={label} {...(hint ? { hint } : {})}>
        <BasedButton label={copied ? "Copied" : "Copy"} variant="secondary" ariaLabel={copied ? "Copied" : `Copy ${label.toLowerCase()}`}
          onClick={() => void copy(address).then(setCopied)} />
      </Row>
      <Snippet testID={`${testID}-value`}>{serverURL ? <><span data-testid="ai-apps-server-url">{serverURL}</span>{address.slice(serverURL.length)}</> : address}</Snippet>
      {copied === false ? <Note>Select the address above and copy it.</Note> : null}
    </Lines>
  );
}

/** Was eingefügt wird, und der Zugang, für den es gilt (nur am Server). */
interface Setup { text: string; access?: string | undefined }

/** Eine Zeile je Client: Name, wo man es einfügt, „Copy setup“; darunter das kopierte Schnipsel, solange sein Zugang gilt. */
function ClientRows({ target, make, disabled, revoked }: { target: AIAppTarget; make: (c: AIAppClient) => Promise<Setup>; disabled: boolean; revoked?: ReadonlySet<string> }) {
  const [made, setShown] = useState<Setup & { client: AIAppClient; copied: boolean }>();
  const shown = made?.access && revoked?.has(made.access) ? undefined : made;
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<AIAppClient>();
  const run = async (client: AIAppClient) => {
    if (busy) return;
    setError(undefined);
    setBusy(client);
    try {
      const setup = await make(client);
      setShown({ ...setup, client, copied: await copy(setup.text) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <Lines gap={3} testID="ai-apps-clients">
      {AI_APP_CLIENTS.map((c) => (
        <Lines key={c.id} gap={2}>
          <Row label={c.name} icon={<ModelLogo model={c.id} />} hint={whereToPaste(c.id, target)}>
            <BasedButton label="Copy setup" ariaLabel={`Copy setup for ${c.name}`} disabled={disabled || busy !== undefined} busy={busy === c.id} onClick={() => void run(c.id)} />
          </Row>
          {shown?.client === c.id ? (
            <Lines gap={1} testID={`ai-apps-setup-${c.id}`}>
              <Snippet>{shown.text}</Snippet>
              <Note>{shown.copied ? `Copied. Paste it into ${pasteTarget(c.id, target)}.` : "Select the text above and copy it."}</Note>
              {ownMemoryOff(c.id) ? <Note>{ownMemoryOff(c.id)}</Note> : null}
            </Lines>
          ) : null}
        </Lines>
      ))}
      {error ? <Note testID="ai-apps-error">{error}</Note> : null}
    </Lines>
  );
}

function localHint(enabled: boolean, status: string, error: string | undefined): string {
  if (!enabled) return "Apps reach Based through a small server on this Mac (127.0.0.1 only). It is off.";
  if (status === "running") return "Running. Apps reach Based on this Mac while the app is open.";
  if (status === "failed") return `Stopped with an error${error ? `: ${error}` : "."}`;
  return "Starting…";
}

/** BSD-630: Adresse des lokalen Servers für MCP-Clients, die HTTP sprechen (127.0.0.1, Token des Macs als Bearer). */
function LocalMcpAddress({ url, inDialog = false }: { url: string; inDialog?: boolean }) {
  const setups = inDialog ? "The setups above find the token automatically" : "The setups under Connect… find the token automatically";
  return <CopyAddress label="Local MCP address" hint={`HTTP clients need this Mac’s local token. ${setups}.`} address={mcpEndpoint(url)} testID="ai-apps-local-mcp" />;
}

function MacTarget() {
  const sync = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const ls = localServer();
  const s = useSyncExternalStore(ls.subscribe, ls.getState);
  useEffect(() => { void ls.cliStatus(); }, [ls]);
  if (s.status === "unavailable") {
    return <Note testID="ai-apps-mac-unavailable">Open Based on your Mac to connect apps there. The Mac app runs Based for them while it is open.</Note>;
  }
  const command = s.cli.target ?? PLACES.cliName;
  const elsewhere = serverTarget(sync, s.url);
  return (
    <Lines gap={4}>
      {elsewhere ? <Note testID="ai-apps-mac-elsewhere">Your mail accounts and pages are on {hostOf(elsewhere.url)}. Apps connected here don’t see them. Choose Server instead.</Note> : null}
      <Row label="Local server" hint={localHint(s.enabled, s.status, s.error)}>
        {s.enabled
          ? <BasedButton label="Turn off" variant="ghost" onClick={() => void ls.setEnabled(false)} />
          : <BasedButton label="Turn on" onClick={() => void ls.setEnabled(true)} />}
      </Row>
      <Row label="Command line tool" hint={s.cli.installed ? `Apps start \`${PLACES.cliName} mcp\`. Installed at ${s.cli.target ?? ""}.` : `Apps start \`${PLACES.cliName} mcp\`, so no token ends up in their settings. Install the command first.`}>
        {s.cli.installed ? null : <BasedButton label="Install…" disabled={s.cli.busy} onClick={() => void ls.installCli()} />}
      </Row>
      {s.cli.message ? <Note>{s.cli.message}</Note> : null}
      <ClientRows target="mac" disabled={!s.cli.installed} make={async (c) => ({ text: macSetup(c, command) })} />
      {s.status === "running" && s.url ? <LocalMcpAddress url={s.url} inDialog /> : null}
    </Lines>
  );
}

type Target = NonNullable<ReturnType<typeof serverTarget>>;
export interface CommandRight {
  name: string; group: string; write: boolean; approval: "none" | "conditional" | "required"; available: boolean; enabled?: boolean;
}
interface Catalog { restricted?: boolean; commands: CommandRight[] }
export const readable = (commands: CommandRight[]) => commands.filter(c => c.available && !c.write).map(c => c.name);
/** Womit eine neue App beginnt: lesen und Memories ablegen, sonst nichts schreiben. Ohne `remember` bliebe Gemerktes bei ihr. */
export const startingAccess = (commands: CommandRight[]) => commands.filter(c => c.available && (!c.write || c.name === "remember")).map(c => c.name);
function accessSummary(catalog: Catalog, names: string[]) {
  if (!names.length) return "No commands allowed";
  const chosen = catalog.commands.filter(c => names.includes(c.name));
  return [names.length + " commands", chosen.filter(c => c.write).length + " write",
    chosen.filter(c => c.approval !== "none").length + " may need approval"].join(" · ");
}
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return "the server"; } };
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function Access({ target, app, initial, close }: {
  target: Target; app?: ServerToken | undefined; initial: string[]; close: (names?: string[], catalog?: Catalog) => void;
}) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [names, setNames] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const path = app ? "/devices/mcp/" + encodeURIComponent(app.id) + "/commands" : "/devices/mcp/commands";
  const { url, token } = target;
  useEffect(() => {
    let live = true;
    void serverCall<Catalog>({ url, token }, "GET", path).then(data => {
      if (!live) return;
      if (app) setNames(data.commands.filter(c => c.enabled).map(c => c.name));
      setCatalog(data);
    }).catch(e => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [url, token, path, app]);
  const save = async () => {
    if (!catalog || saving) return;
    if (!app) { close(names, catalog); return; }
    setSaving(true);
    try {
      await serverCall(target, "POST", path, { commands: names });
      close(names);
    } catch (e) { setError(message(e)); setSaving(false); }
  };
  return (
    <BasedDialog open width={640} title={app ? "Access for " + app.name : "Access for new apps"} testID="command-access"
      onClose={() => close()} busy={saving} form onSubmit={() => void save()}
      actions={<>
        <BasedButton label="Cancel" disabled={saving} onClick={() => close()} />
        <BasedButton label={app ? "Save access" : "Apply"} keys="Mod+Enter" variant="primary" busy={saving} disabled={!catalog} onClick={() => void save()} />
      </>}>
      <section className="app-rights" aria-label="Command access">
      <span role="status">{catalog ? accessSummary(catalog, names) : error || "Loading permissions…"}</span>
      {catalog && <>
        {error && <span role="alert">{error}</span>}
        {catalog.restricted === false && <Note>This app has unrestricted access. Saving limits it to the selected commands.</Note>}
        <Row label="Presets">
          <BasedButton label="Read only" disabled={saving} onClick={() => setNames(readable(catalog.commands))} />
          <BasedButton label="Clear all" disabled={saving} onClick={() => setNames([])} />
        </Row>
        <Lines testID="mcp-commands" gap={3}>
          {[...new Set(catalog.commands.map(c => c.group))].map(group => (
            <section key={group} aria-label={group}>
              <strong>{group}</strong>
              {catalog.commands.filter(c => c.group === group).map(c => (
                <BasedCheck key={c.name} label={c.name} checked={names.includes(c.name)} disabled={saving}
                  description={[c.write ? "Write" : "Read", c.approval === "none" ? "No approval" : c.approval === "required" ? "Approval required" : "Conditional approval", !c.available && "Unavailable until an account is connected"].filter(Boolean).join(" · ")}
                  onChange={checked => setNames(prev => checked ? [...prev, c.name] : prev.filter(n => n !== c.name))} />
              ))}
            </section>
          ))}
        </Lines>
      </>}
      </section>
    </BasedDialog>
  );
}

function ServerTarget({ onOpenSync }: { onOpenSync: () => void }) {
  const ls = localServer();
  const s = useSyncExternalStore(ls.subscribe, ls.getState);
  const sync = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const target = serverTarget(sync, s.url);
  // Claude Desktop startet den Befehl selbst und kennt den PATH der Shell nicht: dafür braucht es den vollen Pfad.
  useEffect(() => { void ls.cliStatus(); }, [ls]);
  const [session, setSession] = useState({ sync, version: 0 });
  if (sync !== session.sync) setSession({ sync, version: session.version + 1 });
  if (!target) {
    return (
      <Lines gap={3}>
        <Note testID="ai-apps-no-server">Connect this workspace to a Based server first. Apps then reach the same pages through it.</Note>
        <Row label="Sync & server"><BasedButton label="Open Sync & server" onClick={onOpenSync} /></Row>
      </Lines>
    );
  }
  return <ServerApps key={session.version} target={target} command={s.cli.target ?? PLACES.cliName}
    missing={s.status === "unavailable" ? "browser" : s.cli.installed ? undefined : "command"} />;
}

function ServerApps({ target, command, missing }: { target: Target; command: string; /** Warum der Pfad des Befehls fehlt: im Browser kennt ihn niemand, am Mac ist er nicht installiert. */ missing: "browser" | "command" | undefined }) {
  const [tokens, setTokens] = useState<ServerToken[]>([]);
  /** Das Gerät, mit dem diese App selbst angemeldet ist: es kann sich hier nicht den eigenen Zugang nehmen. */
  const [current, setCurrent] = useState<string>();
  const [revoking, setRevoking] = useState<string>();
  const [revoked, setRevoked] = useState<ReadonlySet<string>>(new Set());
  const [asked, setAsked] = useState<ServerToken>();
  const [error, setError] = useState<string>();
  const [names, setNames] = useState<string[]>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [edit, setEdit] = useState<ServerToken | "new">();
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState("");
  const { url, token } = target;
  // Mit einem Geräte-Token angemeldet, aber der Server (älter) sagt nicht, welches Gerät das ist: es könnte jedes in der
  // Liste sein. Widerrufen lassen sich dann nur Apps. Mit dem Haupt-Token gibt es kein eigenes Gerät.
  const unsure = !current && token.startsWith("bdo_");
  const load = useCallback(() => {
    return serverCall<{ devices: ServerToken[]; current?: string }>({ url, token }, "GET", "/devices").then(v => { setTokens(v.devices); setCurrent(v.current); }, e => setError(message(e)));
  }, [url, token]);
  useEffect(() => { void load(); }, [load]);
  const revoke = (id: string) => {
    setError(undefined);
    setRevoking(id);
    void serverCall(target, "DELETE", `/devices/${encodeURIComponent(id)}`).then(() => { setRevoked((ids) => new Set(ids).add(id)); return load(); }, (e: unknown) => setError(message(e))).finally(() => setRevoking(undefined));
  };
  useEffect(() => {
    let live = true;
    void serverCall<Catalog>({ url, token }, "GET", "/devices/mcp/commands").then(data => {
      if (live) { setCatalog(data); setNames(startingAccess(data.commands)); }
    }).catch(e => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [url, token, attempt]);
  const make = async (c: AIAppClient) => {
    if (c === "claude-desktop" && missing === "browser") throw new Error("Claude Desktop starts the Based command on your computer. Open the Based app there, install the command (Sync & server → Advanced) and copy this setup from the app.");
    if (c === "claude-desktop" && missing) throw new Error("Install the Based command first (Sync & server → Advanced). Claude Desktop starts it.");
    if (!names) throw new Error("Load command access before creating a token.");
    const r = await serverCall<{ token: string; device?: { id: string } }>(target, "POST", "/devices/mcp", { commands: names, name: tokenName(c, tokens.map((t) => t.name)) });
    if (!r.token?.startsWith("bdm_")) {
      // Der eben angelegte Zugang ist weiter gefasst als gewollt: nicht stehen lassen.
      if (r.device?.id) await serverCall(target, "DELETE", `/devices/${encodeURIComponent(r.device.id)}`).catch(() => undefined);
      void load();
      throw new Error("The server did not issue an MCP-only token.");
    }
    void load();
    if (catalog) setNames(prev => prev === names ? startingAccess(catalog.commands) : prev);
    return { text: serverSetup(c, target.url, r.token, command), access: r.device?.id };
  };
  return (
    <Lines gap={3}>
      {edit && <Access target={target} app={edit === "new" ? undefined : edit} initial={names ?? []} close={(selection, latest) => {
        if (selection && edit === "new" && latest) { setNames(selection); setCatalog(latest); }
        setSaved(selection && edit !== "new" ? "Saved access for " + edit.name : "");
        setEdit(undefined);
      }} />}
      <CopyAddress label="MCP address" serverURL={url.replace(/\/+$/, "")} hint="Claude and ChatGPT on the web: add this address under Connectors or Plugins, then sign in with your Based account. The server needs a public https address. Replace old tokens marked “Owner access”." address={mcpEndpoint(target.url)} testID="ai-apps-server-mcp" />
      {error && <span role="alert">{error}</span>}
      {error && <BasedButton label="Retry" onClick={() => {
        setError(undefined);
        if (!names) setAttempt(n => n + 1);
        void load();
      }} />}
      {saved && <span role="status">{saved}</span>}
      <Row label="Access for the next app" hint={names && catalog ? accessSummary(catalog, names) : error ? "Permissions unavailable" : "Loading permissions…"}>
        <BasedButton label="Edit access" disabled={!names} onClick={() => setEdit("new")} />
      </Row>
      <Note>Copy setup creates a separate token per app. They cannot sync the workspace or administer the server.</Note>
      <ClientRows target="server" disabled={!names} make={make} revoked={revoked} />
      {tokens.length > 0 ? (
        <Lines gap={2} testID="ai-apps-tokens">
          <Note>Apps and devices with their own token</Note>
          {unsure && tokens.some((t) => t.scope !== "mcp") ? <Note testID="ai-apps-unsure">This server does not say which device is this one. Update it to revoke devices here.</Note> : null}
          {tokens.map((t) => (
            <Row key={t.id} label={t.name} hint={(t.scope === "mcp" ? "MCP only · " : "Owner access · ") + (t.id === current ? "This device" : t.lastSeenAt ? `Last used ${relative(new Date(t.lastSeenAt))}` : `Added ${relative(new Date(t.createdAt))}`)}>
              {t.scope === "mcp" && <BasedButton label="Edit access" ariaLabel={"Edit access for " + t.name} onClick={() => setEdit(t)} />}
              {t.id === current || (unsure && t.scope !== "mcp") ? null : <BasedButton label="Revoke" variant="ghost" ariaLabel={`Revoke ${t.name}`} disabled={revoking !== undefined} onClick={() => setAsked(t)} />}
            </Row>
          ))}
        </Lines>
      ) : null}
      {/* Ein widerrufenes Token kommt nicht zurück; wer es benutzt, muss neu eingerichtet oder gekoppelt werden. */}
      <BasedConfirm open={!!asked} title={`Revoke ${asked?.name ?? "access"}?`} actionLabel="Revoke" onClose={() => setAsked(undefined)}
        description={asked?.scope === "mcp" ? `The app loses access to ${hostOf(url)} and must be set up again.` : `This device has owner access. It loses access to ${hostOf(url)} and must be connected again.`}
        onConfirm={() => { if (asked) revoke(asked.id); setAsked(undefined); }} />
    </Lines>
  );
}

export const ConnectAIAppsDialog = guarded("ConnectAIAppsDialog", ConnectAIAppsDialogContent);
function ConnectAIAppsDialogContent({ open, onClose, onOpenSync, initialTarget }: { initialTarget?: AIAppTarget; open: boolean; onClose: () => void; onOpenSync: () => void }) {
  const [target, setTarget] = useState<AIAppTarget>(() => {
    const local = localServer().getState();
    // Gleicht die App mit einem eigenen Server ab, liegen Konten und Seiten dort; der lokale Server kennt sie nicht
    // (Elijá, 28.12.2026: ein neu verbundenes Mailkonto fehlte in `based mcp`).
    return initialTarget ?? (serverTarget(syncConfig.get(), local.url) ? "server" : "mac");
  });
  return (
    <BasedDialog open={open} onClose={onClose} title="Connect AI apps" subtitle="Use Based from Claude Code, Claude Desktop, Cursor, Codex or OpenCode." width={640} testID="ai-apps-dialog"
      actions={<BasedButton label="Done" variant="primary" onClick={onClose} />}>
      <BasedSwitcher label="Where Based runs for the app" items={TARGETS} value={target} onChange={(v) => setTarget(v as AIAppTarget)} testID="ai-apps-target" />
      {target === "mac" ? <MacTarget /> : <ServerTarget onOpenSync={onOpenSync} />}
    </BasedDialog>
  );
}

function AIAppsSection({ navigate }: SettingsSectionProps) {
  const [open, setOpen] = useState(false);
  const rules = settingsPageVisible("agent-work");
  const ls = localServer();
  const local = useSyncExternalStore(ls.subscribe, ls.getState);
  return (
    <Group>
      <Row label="Claude Code, Claude Desktop, Cursor, Codex, OpenCode"
        hint={`Apps read and edit this workspace through the Based MCP server.${rules ? " Writing follows the permission rules under Agents." : ""}`}>
        <BasedButton label="Connect…" variant="primary" onClick={() => setOpen(true)} />
      </Row>
      {local.status === "running" && local.url ? <LocalMcpAddress url={local.url} /> : null}
      {open ? <ConnectAIAppsDialog open onClose={() => setOpen(false)} onOpenSync={() => { setOpen(false); navigate({ name: "settings", page: "sync" }); }} /> : null}
    </Group>
  );
}

// Elijá, 24.12.2026: „Idea Filling, das verstehe ich irgendwie nicht so ganz“ und „Connect AI Apps … so unfassbar
// unübersichtlich“. Die Seite „Based MCP“ verbindet nur noch Apps. Die Ablage der Ideen und die Suche nach Bedeutung
// sind Modelle, die Based selbst nutzt: sie stehen auf der Seite „Models“.
function IdeasAndSearchSection({ navigate, client }: SettingsSectionProps) {
  return (
    <Group>
      <IdeaFiling client={client} />
      <SemanticSearchSetup onOpenSync={() => navigate({ name: "settings", page: "sync" })} />
    </Group>
  );
}

// In der Beta gibt es Models nicht; dort bleiben beide Zeilen auf der MCP-Seite erreichbar.
registerSettingsSection({ id: "ideas-search", page: settingsPageVisible("agents") ? "agents" : "ai-apps", title: "Ideas and search", order: 60, component: IdeasAndSearchSection, keywords: [["Ideas", "File ideas automatically"], ["Idea filing", "File ideas automatically"], "File ideas", ["Inbox", "File ideas automatically"], ["Ablage", "File ideas automatically"], ["whisper", "File ideas automatically"], ["Voice model", "File ideas automatically"], "Search by meaning", ["Semantic search", "Search by meaning"]] });
registerSettingsSection({ id: "ai-apps", page: "ai-apps", title: "AI apps", order: 10, component: AIAppsSection, keywords: ["Apps with access", "Connected apps", "MCP", "MCP server", "Claude Code", "Claude Desktop", "Cursor", "Codex", ["Connect AI apps", "Claude Code, Claude Desktop, Cursor, Codex"], "based mcp", "Berechtigungen"] });
