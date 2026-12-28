// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AgentData, ProjectData } from "@based/brain";
import { DEFAULT_MAX_ASSET_BYTES } from "@based/core";
import { mcpRuntime } from "../chat/mcp.js";
import { sharedAccounts, type SharedKDrive } from "../connections/shared.js";
import { secretVault } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import {
  davChild, fileURLPath, googleDownload, googleFile, googleID, kDriveOrigin, validName,
  type CloudEntry, type CloudList, type CloudSource,
} from "./cloudTypes.js";

export type { CloudEntry, CloudList, CloudSource } from "./cloudTypes.js";
export interface StorageScope { agent?: AgentData; project?: ProjectData; chat?: boolean; googleGuard?: (id: string) => boolean; /** Nur an dieses Konto (`cloudAccount`), sonst Abbruch. */ account?: string }

const KDRIVE = "drive:kdrive";
interface KDriveAccount { driveID: string; email: string; password: string; allowChat: boolean }
const kDriveKey = (a: { driveID: string; email: string }) => `kdrive:${a.driveID}:${a.email}`;
/** Das jetzt verbundene Konto (nie ein Geheimnis): eine Bestätigung gilt nur für das, was sie genannt hat. */
export async function cloudAccount(client: StoreClient, source: CloudSource): Promise<string | undefined> {
  if (source === "google") return mcpRuntime(client).googleDrive()?.id;
  const status = await kDriveStatus();
  return status?.key;
}
async function deviceKDrive(): Promise<KDriveAccount | undefined> {
  const raw = await secretVault().getSecret(KDRIVE);
  return raw ? JSON.parse(raw) as KDriveAccount : undefined;
}
/** Liegt die Anmeldung am Based-Server, gilt sie auf jedem Gerät und geht einer an diesem Gerät vor. */
async function serverKDrive(): Promise<SharedKDrive | undefined> {
  const shared = sharedAccounts();
  // Ein Server, der nicht antwortet, hält die Dateiansicht und den Chat nicht auf.
  await Promise.race([shared.refresh(), new Promise<void>((r) => setTimeout(r, 2000))]);
  return shared.getState().kdrive ?? undefined;
}
const KDRIVE_OFF = "kDrive access is disabled for this agent.";
async function kDrive(scope: StorageScope): Promise<KDriveAccount | "server"> {
  // An ein Konto gebunden: den Server jetzt fragen, denn ein anderes Gerät kann dort inzwischen ein anderes hinterlegt haben.
  if (scope.account !== undefined) await sharedAccounts().refresh(true);
  const there = await serverKDrive();
  const account = there ? undefined : await deviceKDrive();
  if (!there && !account) throw new Error("Connect Infomaniak kDrive first.");
  if (scope.agent || scope.project || (scope.chat && !(there ? there.chat : account!.allowChat))) throw new Error(KDRIVE_OFF);
  if (scope.account !== undefined) {
    if (there && sharedAccounts().getState().unreachable) throw new Error("Your Based server could not be reached. Try again.");
    if (scope.account !== kDriveKey((there ?? account)!)) throw new Error("Drive access changed.");
  }
  return account ?? "server";
}
/** `key`: wem die Anmeldung gehört, wie bei `cloudAccount`. */
export interface KDriveStatus { key: string; driveID: string; email: string; allowChat: boolean; server: boolean; agents: boolean }
export async function kDriveStatus(): Promise<KDriveStatus | undefined> {
  const there = await serverKDrive();
  if (there) return { key: kDriveKey(there), driveID: there.driveID, email: there.email, allowChat: there.chat, server: true, agents: there.agents };
  const account = await deviceKDrive().catch(() => undefined);
  return account && { key: kDriveKey(account), driveID: account.driveID, email: account.email, allowChat: account.allowChat, server: false, agents: false };
}
/** `everywhere`: am Based-Server ablegen, der die Anmeldung vorher prüft; sonst verschlüsselt an diesem Gerät. */
export async function connectKDrive(account: KDriveAccount, everywhere = false) {
  if (!account.email.includes("@") || account.email.includes(":") || !account.password) throw new Error("Enter your Infomaniak email and an application password.");
  if (everywhere) {
    await sharedAccounts().putKDrive({ driveID: account.driveID, email: account.email, password: account.password, chat: account.allowChat });
    await secretVault().setSecret(KDRIVE, undefined);
    return;
  }
  await davList(account);
  await secretVault().setSecret(KDRIVE, JSON.stringify(account));
}
/** Die Anmeldung dieses Geräts an den Server geben. Erst wenn sie dort liegt, verschwindet sie hier. */
export async function shareKDrive() {
  const account = await deviceKDrive();
  if (!account) throw new Error("Connect Infomaniak kDrive first.");
  await connectKDrive(account, true);
}
export async function setKDriveChat(allowChat: boolean) {
  if (await serverKDrive()) { await sharedAccounts().setKDriveUse({ chat: allowChat }); return; }
  const account = await deviceKDrive();
  if (!account) throw new Error("Connect Infomaniak kDrive first.");
  await secretVault().setSecret(KDRIVE, JSON.stringify({ ...account, allowChat }));
}
export const setKDriveAgents = (agents: boolean) => sharedAccounts().setKDriveUse({ agents });
/**
 * Trennt genau das Konto, das dastand und bestätigt wurde. `everywhere`: es liegt am Server und gilt für alle Geräte.
 * Ein anderes, das nur an diesem Gerät liegt, bleibt; es kommt zurück (`true`), weil es jetzt wieder gilt (E9-004).
 */
export async function disconnectKDrive(everywhere: boolean, shown?: string): Promise<boolean> {
  if (everywhere) {
    const there = await serverKDrive();
    if (sharedAccounts().getState().unreachable) throw new Error("Your Based server could not be reached. Try again.");
    if (there && shown !== undefined && kDriveKey(there) !== shown) throw new Error("The connected account changed. Refresh to see its files.");
    if (there) await sharedAccounts().removeKDrive();
    const local = await deviceKDrive().catch(() => undefined);
    if (local && shown !== undefined && kDriveKey(local) !== shown) return true;
  }
  await secretVault().setSecret(KDRIVE, undefined);
  return false;
}

async function request(url: string, init: RequestInit, guard?: () => void): Promise<Response> {
  const { oauthFetch } = await import("../connections/oauth.js");
  const transport = await oauthFetch() ?? globalThis.fetch;
  guard?.();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IDLE_MS);
  try {
    return untilStalled(await transport(url, { ...init, credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal: controller.signal }), controller);
  } catch {
    throw new Error(controller.signal.aborted ? TOO_LONG :
      "Could not reach the storage service. Check the network and browser access, or try the Mac app.");
  } finally { clearTimeout(timer); }
}

const IDLE_MS = 60_000;
const TOO_LONG = "The storage service took too long to respond.";
/** Auch der Inhalt darf nicht ewig stocken: kommt eine Minute lang nichts mehr, bricht das Lesen ab. Langsam ist erlaubt. */
function untilStalled(response: Response, controller: AbortController): Response {
  if (!response.body) return response;
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(out) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stalled = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(TOO_LONG)), IDLE_MS); });
      try {
        const part = await Promise.race([reader.read(), stalled]);
        if (part.done) out.close();
        else out.enqueue(part.value);
      } catch (e) {
        controller.abort();
        void reader.cancel().catch(() => undefined);
        out.error(e);
      } finally { clearTimeout(timer); }
    },
    cancel: (why) => reader.cancel(why),
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

function checked(response: Response): Response {
  if (response.ok) return response;
  if (response.status === 401) throw new Error("Sign in again or check the application password.");
  if (response.status === 403) throw new Error("Access denied. Check the file permissions and the connected account.");
  if (response.status === 404) throw new Error("The file or folder is no longer available.");
  if (response.status === 412) throw new Error("A file with this name already exists. Rename your file before uploading.");
  throw new Error("Storage request failed (HTTP " + response.status + ").");
}

async function google(client: StoreClient, path: string, scope: StorageScope = {}, body?: Blob) {
  const rt = mcpRuntime(client);
  if (!rt.googleDrive(scope)) await rt.refresh();
  const connection = rt.googleDrive(scope);
  if (!connection) throw new Error("Connect Google Drive in Connections and allow access.");
  const guard = () => {
    if (rt.googleDrive(scope)?.id !== connection.id || (scope.googleGuard && !scope.googleGuard(connection.id)) || (scope.account !== undefined && scope.account !== connection.id)) throw new Error("Drive access changed.");
  };
  guard();
  if (rt.serverDrive(connection.id)) {
    // Die Anmeldung liegt am Based-Server: er stellt die Anfrage, das Token bleibt dort.
    const response = await rt.serverDriveFile(connection.id, path, body);
    guard();
    return checked(response);
  }
  const url = "https://www.googleapis.com/" + (body ? "upload/" : "") + "drive/v3/files" + path;
  const send = async (renew: boolean) => {
    const token = await rt.googleDriveToken(connection.id, renew, scope);
    const response = await request(url, { headers: { Authorization: "Bearer " + token }, ...(body ? { method: "POST", body } : {}) }, guard);
    guard();
    return response;
  };
  const result = await send(false);
  return checked(result.status === 401 ? await send(true) : result);
}

async function dav(account: KDriveAccount, path: string, method: "PROPFIND" | "PUT" | "GET", file?: File) {
  const creds = new TextEncoder().encode(account.email + ":" + account.password);
  const auth = "Basic " + btoa(Array.from(creds, (v) => String.fromCharCode(v)).join(""));
  const folder = method === "PROPFIND";
  const url = kDriveOrigin(account.driveID) + "/" + fileURLPath(path) + (folder && path ? "/" : "");
  const headers: Record<string, string> = { Authorization: auth };
  if (folder) Object.assign(headers, { Depth: "1", "Content-Type": "application/xml; charset=utf-8" });
  if (file) headers["If-None-Match"] = "*";
  const xml = '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getcontenttype/></d:prop></d:propfind>';
  return checked(await request(url, { method, headers, body: folder ? xml : file }));
}

export function parseDav(xml: string, origin: string, parent: string): CloudEntry[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Invalid WebDAV response.");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.documentElement.localName !== "multistatus") throw new Error("The server did not return a WebDAV directory.");
  const entries: CloudEntry[] = [];
  for (const item of doc.getElementsByTagNameNS("DAV:", "response")) {
    const text = (name: string) => item.getElementsByTagNameNS("DAV:", name)[0]?.textContent?.trim() ?? "";
    const id = davChild(origin, parent, text("href"));
    if (!id) continue;
    const folder = !!item.getElementsByTagNameNS("DAV:", "collection").length;
    const bytes = text("getcontentlength");
    entries.push({ id, name: id.split("/").at(-1)!, folder, size: bytes ? Number(bytes) : undefined, mime: text("getcontenttype"),
      url: origin + "/" + fileURLPath(id) + (folder ? "/" : "") });
  }
  return entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
}
async function davList(account: KDriveAccount, folder = ""): Promise<CloudList> {
  const response = await dav(account, folder, "PROPFIND");
  return { entries: parseDav(await response.text(), kDriveOrigin(account.driveID), folder) };
}

/** Check the current parent chain on the provider, including moves since a previous tool call.
 * Never follow shortcuts, trust a cached path or infer access from a file name. */
export async function checkGoogleParents(client: StoreClient, id: string, roots: readonly string[], scope: StorageScope): Promise<void> {
  let current = googleID(id);
  const seen = new Set<string>();
  while (seen.size < 100 && !seen.has(current)) {
    seen.add(current);
    const response = await google(client, "/" + current + "?fields=id,parents,trashed,mimeType&supportsAllDrives=true", scope);
    const entry = await response.json() as { id: string; parents?: string[]; trashed: boolean; mimeType: string };
    if (entry.trashed !== false || entry.id !== current || entry.mimeType === "application/vnd.google-apps.shortcut") break;
    if (roots.includes(current)) {
      if (entry.mimeType === "application/vnd.google-apps.folder") return;
      break;
    }
    if (!entry.parents?.[0] || entry.parents.length !== 1) break;
    current = googleID(entry.parents[0]);
  }
  throw new Error("Outside the approved folders.");
}

export interface GoogleSearch { query?: string; modifiedAfter?: string }

export async function listCloudFiles(client: StoreClient, source: CloudSource, folder = "", token?: string, scope: StorageScope = {}, foldersOnly = false, search?: GoogleSearch): Promise<CloudList> {
  if (source === "kdrive") {
    const account = await kDrive(scope);
    if (account !== "server") return davList(account, folder);
    return await (await sharedAccounts().kDriveFile("list", folder)).json() as CloudList;
  }
  const filters = ["trashed = false"];
  if (folder || !search) filters.push("'" + googleID(folder || "root") + "' in parents");
  if (foldersOnly) filters.push("mimeType = 'application/vnd.google-apps.folder'");
  if (search?.query) {
    const term = search.query.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
    filters.push("(name contains '" + term + "' or fullText contains '" + term + "')");
  }
  if (search?.modifiedAfter) filters.push("modifiedTime > '" + new Date(search.modifiedAfter).toISOString() + "'");
  const params = new URLSearchParams({
    q: filters.join(" and "),
    fields: "nextPageToken,incompleteSearch,files(id,name,mimeType,size,modifiedTime)", pageSize: "100",
    orderBy: search ? "modifiedTime desc" : "folder,name_natural",
    supportsAllDrives: "true", includeItemsFromAllDrives: "true",
  });
  if (token) params.set("pageToken", token);
  const response = await google(client, "?" + params, scope);
  const data = await response.json() as { files?: Parameters<typeof googleFile>[0][]; nextPageToken?: string; incompleteSearch?: boolean };
  return { entries: (data.files ?? []).map(googleFile), more: data.nextPageToken, truncated: data.incompleteSearch };
}

/** Name eines Google-Ordners, der ohne seinen Weg geöffnet wurde (Lesezeichen, Neuladen). */
export async function googleFolderName(client: StoreClient, id: string): Promise<string> {
  const entry = await (await google(client, "/" + googleID(id) + "?fields=name&supportsAllDrives=true")).json() as { name?: string };
  if (!entry.name) throw new Error("The file or folder is no longer available.");
  return entry.name;
}

export async function listCloudFolders(client: StoreClient, source: CloudSource, folderID?: string): Promise<Array<{ id: string; name: string }>> {
  const folders: Array<{ id: string; name: string }> = [];
  let more: string | undefined;
  do {
    const page = await listCloudFiles(client, source, folderID, more, {}, true);
    folders.push(...page.entries.filter((e) => e.folder).map(({ id, name }) => ({ id, name })));
    more = page.more;
  } while (more);
  return folders;
}

export async function uploadCloudFile(client: StoreClient, source: CloudSource, file: File, folderID?: string, scope: StorageScope = {}): Promise<{ id: string; name: string }> {
  if (!validName(file.name)) throw new Error("Choose a valid filename.");
  if (file.size > DEFAULT_MAX_ASSET_BYTES) throw new Error("This file is too large for Drive.");
  if (source === "kdrive") {
    const id = (folderID ? folderID + "/" : "") + file.name;
    const account = await kDrive(scope.account === undefined ? {} : { account: scope.account });
    if (account === "server") await sharedAccounts().kDriveFile("file", id, file);
    else await dav(account, id, "PUT", file);
    return { id, name: file.name };
  }
  const boundary = "based_" + crypto.randomUUID();
  const metadata = JSON.stringify({ name: file.name, ...(folderID ? { parents: [googleID(folderID)] } : {}) });
  const body = new Blob([
    "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + metadata + "\r\n",
    "--" + boundary + "\r\nContent-Type: " + (file.type || "application/octet-stream") + "\r\n\r\n", file, "\r\n--" + boundary + "--\r\n",
  ], { type: "multipart/related; boundary=" + boundary });
  const response = await google(client, "?uploadType=multipart&supportsAllDrives=true&fields=id,name", scope, body);
  return response.json();
}

const kDriveRead = (account: KDriveAccount | "server", id: string) => account === "server" ? sharedAccounts().kDriveFile("file", id) : dav(account, id, "GET");

export async function readCloudFile(client: StoreClient, source: CloudSource, entry: CloudEntry, scope: StorageScope = {}, max = DEFAULT_MAX_ASSET_BYTES): Promise<File> {
  if (entry.folder) throw new Error("Choose a file.");
  if ((entry.size ?? 0) > max) throw new Error("The file exceeds the size limit.");
  const spec = source === "google" ? googleDownload(entry) : undefined;
  const response = spec ? await google(client, "/" + spec.path, scope) : await kDriveRead(await kDrive(scope), entry.id);
  if (Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel();
    throw new Error("The file exceeds the size limit.");
  }
  const data = await response.blob();
  if (data.size > max) throw new Error("The file exceeds the size limit.");
  return new File([data], spec?.name ?? entry.name, { type: spec?.mime || (source === "kdrive" && entry.mime) || data.type });
}
