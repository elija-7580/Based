// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Your own service“: Adresse oder Programm eintragen, Based sieht nach, was es kann, dann verbinden. Felder in der
// Karte, kein Fenster. Erst das Gefundene, dann das Ja: man sieht vorher, wohin Anfragen gehen und was sie tun dürfen.
import { internalHost, loopbackHost, type Connection } from "@based/brain";
import { splitCommand } from "@based/brain/mcp";
import { BasedButton, BasedCheck, BasedField, BasedSwitcher, BasedTextArea, useBasedShowMore } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { McpRuntime } from "../chat/mcp.js";
import { ConnectionForm } from "./ConnectionForm.js";
import { addOwnService, ownBlocked, ownHome, ownPlaces, ownPlacesVersion, placeHint, readVariables, subscribeOwnPlaces, updateOwnService, type OwnPlace } from "./ownServices.js";
import { sharedAccounts, SharedRequestError, type OwnFound, type OwnSignIn } from "./shared.js";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
type SignInType = OwnSignIn["type"];
const SIGN_INS = [{ id: "none", label: "None" }, { id: "token", label: "Token" }, { id: "header", label: "API key" }, { id: "basic", label: "Password" }];
const hostOf = (address: string): string => {
  const raw = address.trim();
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`).hostname; } catch { return ""; }
};

/** „npx -y @modelcontextprotocol/server-filesystem ~/Docs“ → „filesystem“. */
export function programName(command: string): string {
  const [first = "", ...args] = splitCommand(command);
  const runner = /^(npx|bunx|uvx|node|python3?|pnpm|npm|deno|bun|docker)$/.test(first.split("/").at(-1)!);
  const main = (runner ? args.find((a) => /\.(m?[jt]s|py)$/.test(a)) ?? args.find((a) => !a.startsWith("-") && !/^(run|exec|dlx|tool)$/.test(a)) : undefined) ?? first;
  return main.split("/").at(-1)!.replace(/@[^@]*$/, "").replace(/\.(m?[jt]s|py)$/, "").replace(/^(mcp-)?server-|^mcp-|-mcp(-server)?$/g, "") || first;
}

/** Name der Wahl darüber, ein Satz darunter. */
function Choice({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="conn-choice"><span className="t-label" aria-hidden="true">{label}</span>{children}{hint ? <span className="t-desc">{hint}</span> : null}</div>;
}

function Found({ found }: { found: OwnFound }) {
  const { shown, toggle } = useBasedShowMore(found.actions, 5, "actions");
  const top = useRef<HTMLDivElement>(null);
  // Das Gefundene steht unter den Feldern: in einem niedrigen Fenster sähe man sonst nicht, dass etwas passiert ist.
  useEffect(() => { top.current?.scrollIntoView({ block: "nearest" }); }, []);
  const kind = found.service === "api" ? "REST API" : found.service === "mcp" ? "MCP server" : "Program with MCP";
  return (
    <div className="conn-found" ref={top} role="status" data-testid="own-found">
      <strong>Found {found.name}</strong>
      <span className="t-desc">{[kind, found.described ? `${found.total} ${found.total === 1 ? "action" : "actions"}` : "", found.url ? `requests go to ${found.url}` : ""].filter(Boolean).join(" · ")}</span>
      {found.described ? <>
        <ul className="conn-actions-list">{shown.map((a) => <li key={a.name}><span className="conn-action-name">{a.name}</span><span className="t-meta">{a.write ? "Changes data" : "Reads"}</span>{a.description ? <span className="t-desc">{a.description}</span> : null}</li>)}</ul>
        {toggle ? <span>{toggle}</span> : null}
      </> : <span className="t-desc" data-testid="own-undescribed">This API has no description Based can read. Agents can still send requests to it if you tell them what to ask for. If the service has an OpenAPI file, enter its address instead.</span>}
    </div>
  );
}

function Fields({ rt, c, home, onDone, onCancel }: { rt: McpRuntime; c?: Connection | undefined; home?: OwnPlace | undefined; onDone(message?: string): void; onCancel?: (() => void) | undefined }) {
  const places = ownPlaces(), saved = c && home?.client.find(c)?.own;
  const canRun = places.some((p) => p.programs);
  const [kind, setKind] = useState<"address" | "program">(c?.data.service === "program" ? "program" : "address");
  const [address, setAddress] = useState(c?.data.url ?? "");
  const [command, setCommand] = useState(() => (c?.data.command ? [c.data.command, ...(c.data.args ?? [])].map((a) => (/^[^\s"']+$/.test(a) ? a : a.includes('"') ? `'${a}'` : `"${a}"`)).join(" ") : ""));
  const [variables, setVariables] = useState("");
  const [signIn, setSignIn] = useState<SignInType>(saved?.signIn ?? "none");
  const [label, setLabel] = useState(saved?.label ?? "");
  const [secret, setSecret] = useState("");
  const [chosen, setChosen] = useState<OwnPlace["id"] | undefined>(home?.id);
  const [network, setNetwork] = useState(saved?.network === true);
  const [needsNetwork, setNeedsNetwork] = useState(saved?.network === true);
  const [found, setFound] = useState<OwnFound>();
  const [name, setName] = useState(c?.name ?? "");
  const [access, setAccess] = useState<"read" | "write">(saved?.readOnly ? "read" : "write");
  const [agents, setAgents] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const running = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => running.current?.abort(), []);

  const host = hostOf(address), usable = places.filter((p) => kind === "address" || p.programs);
  // „localhost“ meint fast immer den Rechner, vor dem man sitzt.
  const place = usable.find((p) => p.id === chosen) ?? (loopbackHost(host) ? usable.find((p) => p.id === "mac") : undefined) ?? usable[0];
  const askNetwork = kind === "address" && (needsNetwork || (host !== "" && internalHost(host)));
  /** Was das Prüfen betrifft, macht das Gefundene ungültig. */
  const changed = <T,>(set: (v: T) => void) => (v: T) => { set(v); setFound(undefined); setError(undefined); };
  const keeps = saved !== undefined && signIn === (saved.signIn ?? "none") && !secret && label === (saved.label ?? "");
  const vars = readVariables(variables);
  const onlyName = c !== undefined && !found && keeps && (kind === "address" ? address === (c.data.url ?? "") && place?.id === home?.id && access === (saved.readOnly ? "read" : "write") : !variables.trim());

  const credentials = (): OwnSignIn => signIn === "token" ? { type: "token", token: secret.trim() } : signIn === "header" ? { type: "header", name: label.trim(), value: secret.trim() } : signIn === "basic" ? { type: "basic", user: label.trim(), password: secret } : { type: "none" };
  const signedIn = signIn === "none" || keeps || ((signIn === "token" || label.trim() !== "") && (signIn === "basic" || secret.trim() !== ""));
  const ready = kind === "address" ? address.trim() !== "" && signedIn && (!askNetwork || network) : command.trim() !== "" && !("problem" in vars);

  const check = () => {
    const abort = new AbortController();
    running.current = abort;
    setBusy(true); setError(undefined);
    const id = c ? { id: c.id } : {};
    void (async () => {
      if (kind === "address") return place!.client.checkOwn({ ...id, url: address.trim(), ...(keeps ? {} : { signIn: credentials() }), network: askNetwork && network }, abort.signal);
      const [first, ...args] = splitCommand(command);
      return place!.client.checkOwn({ ...id, program: { command: first!, args, ...("env" in vars && Object.keys(vars.env).length ? { env: vars.env } : {}) } }, abort.signal);
    })().then((f) => { const shown = f.service === "program" ? { ...f, name: programName(command) } : f; setFound(shown); setName((n) => n || shown.name); }, (e: unknown) => {
      if (abort.signal.aborted) return;
      setError(message(e));
      if (e instanceof SharedRequestError && e.needs === "network") setNeedsNetwork(true);
    }).finally(() => { if (!abort.signal.aborted) setBusy(false); });
  };
  const save = () => {
    if (onlyName && name.trim() !== c.name) {
      setBusy(true);
      return void rt.update(c.id, { name: name.trim() }).then(() => onDone(`Saved ${name.trim()}.`), (e: unknown) => { setBusy(false); setError(message(e)); });
    }
    if (!found) return check();
    setBusy(true); setError(undefined);
    const input = { name, found, place: place!, readOnly: found.service === "api" && access === "read", command: kind === "program" ? splitCommand(command) : undefined };
    void (c ? updateOwnService(rt, c, input).then(() => c.id) : addOwnService(rt, input, agents).then((x) => x.id))
      .then((id) => rt.verifyNew([id]).catch(() => undefined))
      .then(() => onDone(c ? `Saved ${name.trim()}.` : `Connected ${name.trim()}.`), (e: unknown) => { setBusy(false); setFound(undefined); setError(message(e)); });
  };

  if (!place) return null;
  const rename = onlyName && name.trim() !== c.name;
  return (
    <ConnectionForm submit={found || rename ? (c ? "Save" : "Connect") : "Check"} busy={busy} waits disabled={found || rename ? !name.trim() : !ready} onSubmit={save} onCancel={onCancel}>
      {c ? <BasedField label="Name" value={name} onChange={setName} required /> : null}
      {canRun && !c ? <Choice label="What to connect"><BasedSwitcher label="What to connect" value={kind} disabled={busy} onChange={(v) => { changed(setKind)(v as "address" | "program"); }} items={[{ id: "address", label: "Address" }, { id: "program", label: "Program on this Mac" }]} /></Choice> : null}
      {kind === "address" ? <>
        <BasedField label="Address" value={address} onChange={changed(setAddress)} disabled={busy} inputMode="url" autoComplete="off" required placeholder="http://192.168.1.20:8080 or https://tasks.example.com" {...(c ? {} : { autoFocus: true })}
          hint="The service itself, its OpenAPI file or its MCP address." />
        {usable.length > 1 ? <Choice label="Reached from" hint={placeHint(place)}><BasedSwitcher label="Reached from" value={place.id} disabled={busy} onChange={(v) => changed(setChosen)(v as OwnPlace["id"])} items={usable.map((p) => ({ id: p.id, label: p.label }))} /></Choice>
          : loopbackHost(host) && !place.computer ? <p className="t-desc" data-testid="own-localhost">Here, “{host}” is your Based server itself. For a service on your Mac, open Based on that Mac and add it there.</p> : null}
        {askNetwork ? <BasedCheck label="Allow this address in your own network" checked={network} disabled={busy} onChange={changed(setNetwork)} description="Only for this service. Based contacts no other device in your network." /> : null}
        <Choice label="Sign-in"><BasedSwitcher label="Sign-in" value={signIn} disabled={busy} onChange={(v) => { changed(setSignIn)(v as SignInType); setLabel(v === saved?.signIn ? saved.label ?? "" : v === "header" ? "X-API-Key" : ""); setSecret(""); }} items={SIGN_INS} /></Choice>
        {signIn === "header" ? <BasedField label="Header" value={label} onChange={changed(setLabel)} disabled={busy} autoComplete="off" required hint="The name the service expects, for example X-API-Key." /> : null}
        {signIn === "basic" ? <BasedField label="Username" value={label} onChange={changed(setLabel)} disabled={busy} autoComplete="off" required /> : null}
        {signIn === "none" ? null : <BasedField label={signIn === "token" ? "Token" : signIn === "header" ? "Key" : "Password"} type="password" value={secret} onChange={changed(setSecret)} disabled={busy} autoComplete="off"
          {...(keeps ? { placeholder: "Saved. Enter a new one to replace it" } : { required: signIn !== "basic" })}
          hint={`${signIn === "token" ? "Sent as “Authorization: Bearer …”. " : ""}Stored encrypted ${place.id === "mac" ? "on this Mac" : place.computer ? `on ${place.computer}` : "on your Based server"}, never shown to agents.`} />}
      </> : <>
        <BasedField label="Command" value={command} onChange={changed(setCommand)} disabled={busy} autoComplete="off" required placeholder="npx -y @modelcontextprotocol/server-filesystem /Users/me/Documents"
          hint={`A program that speaks MCP. Based starts it on ${place.computer ?? "this Mac"} with your rights, so only use one you trust.`} />
        <BasedTextArea label="Variables" value={variables} onChange={changed(setVariables)} rows={2} disabled={busy} placeholder={c ? "Saved. Enter all of them again to replace them" : "API_KEY=…"} hint="Optional, one per line. Stored encrypted on this Mac." {...("problem" in vars ? { error: vars.problem } : {})} />
      </>}
      {error ? <p className="t-desc conn-error" role="alert" data-testid="connection-error">{error}</p> : null}
      {found ? <>
        <Found found={found} />
        {c ? null : <BasedField label="Name" value={name} onChange={setName} disabled={busy} required />}
        {found.service === "api" ? <Choice label="Access" hint={access === "read" ? "Chat and agents can only look things up." : "Every change waits for your okay."}><BasedSwitcher label="Access" value={access} disabled={busy} onChange={(v) => setAccess(v as "read" | "write")} items={[{ id: "write", label: "Read and change" }, { id: "read", label: "Read only" }]} /></Choice>
          : <p className="t-desc">Every change waits for your okay.</p>}
        {c ? null : <BasedCheck label="Let agents use it" checked={agents} disabled={busy} onChange={setAgents} description="Also agents that work in the background. Without this, only chat can use it." />}
      </> : null}
    </ConnectionForm>
  );
}

function usePlaces() {
  useSyncExternalStore(subscribeOwnPlaces, ownPlacesVersion);
  useEffect(() => { void sharedAccounts().refresh(); }, []);
}

export function OwnServiceForm({ rt, onDone, onCancel }: { rt: McpRuntime; onDone(message?: string): void; onCancel(): void }) {
  usePlaces();
  if (ownPlaces().length) return <Fields rt={rt} onDone={onDone} onCancel={onCancel} />;
  return <div className="conn-form"><p className="t-desc" data-testid="own-blocked">{ownBlocked()}</p><div className="conn-form-actions"><BasedButton label="Back" variant="ghost" onClick={onCancel} /></div></div>;
}

export function OwnServiceEdit({ rt, c, onDone }: { rt: McpRuntime; c: Connection; onDone(message?: string): void }) {
  usePlaces();
  const home = ownHome(c), other = c.data.computer !== undefined && !home;
  if (home || (!other && ownPlaces().length)) return <Fields rt={rt} c={c} home={home} onDone={onDone} />;
  return <NameOnly rt={rt} c={c} onDone={onDone} note={other ? `This service runs on ${c.data.computer}. Open Based there to change its address or sign-in.` : ownBlocked()} />;
}
function NameOnly({ rt, c, note, onDone }: { rt: McpRuntime; c: Connection; note: string; onDone(message?: string): void }) {
  const [name, setName] = useState(c.name);
  const [error, setError] = useState<string>();
  return <ConnectionForm submit="Save" disabled={!name.trim()} onSubmit={() => void rt.update(c.id, { name: name.trim() }).then(() => onDone(`Saved ${name.trim()}.`), (e: unknown) => setError(message(e)))}>
    <p className="t-desc" data-testid="own-elsewhere">{note}</p>
    <BasedField label="Name" value={name} onChange={setName} required {...(error ? { error } : {})} />
  </ConnectionForm>;
}
