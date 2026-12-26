// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Infomaniak kDrive mit der Anmeldung am Server (Elijá, 26.12.2026): WebDAV mit Kennung und Anwendungspasswort.
// Angesprochen wird nur die Adresse des einen Drives; das Passwort folgt nie einer Umleitung. Löschen, Verschieben und
// Überschreiben ohne Prüfung gibt es hier nicht.
import { davChild, fileURLPath, kDriveOrigin, pathSegments } from "@based/brain/cloud-paths";
import { parseMultistatus } from "@based/brain/calendar";
import { DEFAULT_MAX_ASSET_BYTES } from "@based/core";

const CALL_TIMEOUT_MS = 60_000;
const FILE_TIMEOUT_MS = 120_000;
const LIST_BYTES = 16 << 20;

export interface KDriveLogin { driveID: string; email: string; password: string }
export interface KDriveEntry { id: string; name: string; folder: boolean; size?: number; mime?: string; url: string }
export interface KDriveFile { bytes: Uint8Array; type: string; /** Fassung laut Server, nur eine starke. */ etag?: string }

/** `status` ist der von kDrive, 0 ohne Antwort. */
export class KDriveError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Ein gültiger Pfad im Drive, ohne Schrägstrich am Rand; sonst ein Fehler. */
export function kDrivePath(path: string, root = false): string {
  const parts = pathSegments(path);
  if (!parts.length && !root) throw new KDriveError("Choose a file.", 400);
  return parts.join("/");
}
export const splitPath = (path: string) => {
  const at = path.lastIndexOf("/");
  return { folder: at < 0 ? "" : path.slice(0, at), name: path.slice(at + 1) };
};

async function limited(res: Response, max: number): Promise<Uint8Array> {
  const tooLarge = () => new KDriveError("The file is too large.", 413);
  if (Number(res.headers.get("content-length")) > max) { await res.body?.cancel(); throw tooLarge(); }
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) throw tooLarge();
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

const PROPS = '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getcontenttype/></d:prop></d:propfind>';
const MESSAGES: Record<number, string> = {
  401: "kDrive did not accept the sign-in. Check the email and the application password.",
  403: "kDrive does not allow this. Check the permissions of the file.",
  404: "The file or folder is no longer in kDrive.",
  409: "The folder is no longer in kDrive.",
  412: "The file changed in the meantime, or a file with this name already exists.",
  423: "The file is locked in kDrive.",
  507: "kDrive is full.",
};

/** Nur damit lehnt kDrive das Schreiben ab, wenn jemand die Datei im selben Moment ändert. */
export function strongTag(file: KDriveFile): string {
  if (!file.etag) throw new KDriveError("kDrive did not say which version of the file this is, so it cannot be changed safely. Nothing was saved. Create a new file instead.", 412);
  return file.etag;
}

export class KDriveClient {
  private readonly origin: string;
  constructor(private readonly login: KDriveLogin, private readonly request: typeof fetch = fetch) { this.origin = kDriveOrigin(login.driveID); }

  private async send(method: "PROPFIND" | "GET" | "PUT", path: string, o: { headers?: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal | undefined; timeout?: number } = {}): Promise<Response> {
    const folder = method === "PROPFIND";
    const url = `${this.origin}/${fileURLPath(path)}${folder && path ? "/" : ""}`;
    const Authorization = "Basic " + Buffer.from(`${this.login.email}:${this.login.password}`, "utf8").toString("base64");
    const signal = AbortSignal.any([...(o.signal ? [o.signal] : []), AbortSignal.timeout(o.timeout ?? CALL_TIMEOUT_MS)]);
    let res: Response;
    try {
      res = await this.request(url, { method, redirect: "error", signal, headers: { Authorization, ...o.headers },
        ...(o.body === undefined ? {} : { body: typeof o.body === "string" ? o.body : new Uint8Array(o.body) }) });
    } catch (e) {
      if (o.signal?.aborted) throw e;
      throw new KDriveError("kDrive could not be reached. Try again.", 0);
    }
    if (res.ok) return res;
    await res.body?.cancel();
    throw new KDriveError(MESSAGES[res.status] ?? `kDrive answered with an error (HTTP ${res.status}).`, res.status);
  }

  /** Inhalt eines Ordners, Ordner zuerst; `""` ist die oberste Ebene. */
  async list(folder: string, signal?: AbortSignal): Promise<KDriveEntry[]> {
    const res = await this.send("PROPFIND", folder, { body: PROPS, headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" }, signal });
    const xml = Buffer.from(await limited(res, LIST_BYTES)).toString("utf8");
    if (res.status !== 207 || /<!DOCTYPE|<!ENTITY/i.test(xml) || !/<(?:[\w.-]+:)?multistatus[\s>]/.test(xml)) throw new KDriveError("kDrive did not return a folder.", 502);
    const out: KDriveEntry[] = [];
    for (const row of parseMultistatus(xml)) {
      const id = davChild(this.origin, folder, row.href);
      if (!id) continue;
      const isFolder = /<collection[\s/>]/.test(row.props);
      const size = /<getcontentlength>\s*(\d+)\s*</.exec(row.props)?.[1];
      const mime = /<getcontenttype>\s*([^<\s;]+)/.exec(row.props)?.[1];
      out.push({ id, name: splitPath(id).name, folder: isFolder, ...(size && !isFolder ? { size: Number(size) } : {}), ...(mime && !isFolder ? { mime } : {}), url: `${this.origin}/${fileURLPath(id)}${isFolder ? "/" : ""}` });
    }
    return out.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
  }

  async read(path: string, max = DEFAULT_MAX_ASSET_BYTES, signal?: AbortSignal): Promise<KDriveFile> {
    const res = await this.send("GET", path, { signal, timeout: FILE_TIMEOUT_MS });
    const etag = res.headers.get("etag") ?? "";
    return { bytes: await limited(res, max), type: res.headers.get("content-type") ?? "application/octet-stream", ...(/^"[^"]*"$/.test(etag) ? { etag } : {}) };
  }

  /**
   * Neue Datei. Gibt es den Namen schon, bleibt die vorhandene unberührt, auch wenn der Dienst die Bedingung übergeht.
   * `mayWrite` läuft direkt vor dem Schreiben und wirft, wenn es inzwischen nicht mehr erlaubt ist.
   */
  async create(path: string, bytes: Uint8Array, type: string, signal?: AbortSignal, mayWrite?: () => void): Promise<void> {
    await this.free(path, signal);
    mayWrite?.();
    await this.send("PUT", path, { body: bytes, headers: { "Content-Type": type, "If-None-Match": "*" }, signal, timeout: FILE_TIMEOUT_MS });
  }
  /** Ist der Name im Ordner noch frei? Groß und klein gelten als derselbe Name. */
  async free(path: string, signal?: AbortSignal): Promise<void> {
    const { folder, name } = splitPath(path);
    const same = (n: string) => n.normalize("NFC").toLowerCase();
    if ((await this.list(folder, signal)).some((e) => same(e.name) === same(name))) throw new KDriveError("A file with this name already exists. Choose another name.", 412);
  }

  /** Vorhandene Datei ersetzen, nur in der Fassung, die der Aufrufer gerade gelesen hat. Ohne starken ETag gar nicht. */
  async replace(path: string, bytes: Uint8Array, was: KDriveFile, signal?: AbortSignal): Promise<void> {
    await this.send("PUT", path, { body: bytes, headers: { "Content-Type": was.type, "If-Match": strongTag(was) }, signal, timeout: FILE_TIMEOUT_MS });
  }
}
