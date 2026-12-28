// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { secretVault, syncConfig } from "../shell/storage.js";
import { cloudAccount, disconnectKDrive, kDriveStatus, listCloudFiles, listCloudFolders, parseDav, readCloudFile, uploadCloudFile } from "./cloud.js";
import { davChild, fileURLPath, googleDownload, googleFile, googleID, kDriveOrigin } from "./cloudTypes.js";
import { driveRouteFromHash, driveRouteToHash } from "./route.js";
import type { StoreClient } from "../worker/client.js";
import { cloudStorageTools } from "./cloudTools.js";

import { allowGoogleMcp, googleAccess, setGoogleAccess } from "./googleAccess.js";
import { prompts } from "../shell/prompts.js";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";

const mock = vi.hoisted(() => ({
  request: vi.fn(),
  token: vi.fn(async () => "test-access"),
  server: vi.fn((): string | undefined => undefined),
  file: vi.fn(async (_id: string, _path: string, _body?: Blob) => new Response("{}")),
  drive: vi.fn((): { id: string } | undefined => ({ id: "google-1" })),
}));
vi.mock("../connections/oauth.js", () => ({ oauthFetch: async () => mock.request }));
vi.mock("../chat/mcp.js", () => ({ mcpRuntime: () => ({ serverDrive: mock.server, serverDriveFile: mock.file, googleDrive: mock.drive, googleDriveToken: mock.token }) }));
const client = {} as StoreClient;
const origin = "https://12345.connect.kdrive.infomaniak.com";

describe("cloud storage", () => {
  it("preserves source identities in deep links, including nested folders", () => {
    for (const source of ["google", "kdrive", "computer"] as const) {
      const r = { name: "drive", source, cloudFolder: "Fotos/Flüsse & Seen" } as const;
      expect(driveRouteFromHash(driveRouteToHash(r))).toEqual(r);
    }
    expect(driveRouteFromHash("drive-cloud-unknown")).toBeUndefined();
  });

  it("accepts only numeric kDrive IDs and direct WebDAV children", () => {
    expect(kDriveOrigin("12345")).toBe(origin);
    expect(() => kDriveOrigin("12345.other.invalid")).toThrow();
    expect(fileURLPath("Folder/Über uns")).toBe("Folder/%C3%9Cber%20uns");
    expect(() => fileURLPath("Folder/../private")).toThrow();
    expect(davChild(origin, "photos", "https://other.invalid/photos/file")).toBeUndefined();
    expect(davChild(origin, "photos", "/photos/%2Fsecret")).toBeUndefined();
    expect(davChild(origin, "photos", "/photos/other/hidden")).toBeUndefined();
    expect(davChild(origin, "photos", "/other/hidden")).toBeUndefined();
  });

  it("reads namespaced listings, dropping parent and cross-host links", () => {
    const listing = '<d:multistatus xmlns:d="DAV:">' +
      "<d:response><d:href>/photos/</d:href></d:response>" +
      "<d:response><d:href>/photos/Foto%20A.jpg</d:href><d:propstat><d:prop><d:getcontentlength>23</d:getcontentlength></d:prop></d:propstat></d:response>" +
      "<d:response><d:href>/photos/Trips/</d:href><d:resourcetype><d:collection/></d:resourcetype></d:response>" +
      "<d:response><d:href>https://other.invalid/photos/private</d:href></d:response></d:multistatus>";
    expect(parseDav(listing, origin, "photos")).toMatchObject([
      { name: "Trips", folder: true, id: "photos/Trips" },
      { name: "Foto A.jpg", folder: false, size: 23, url: origin + "/photos/Foto%20A.jpg" },
    ]);
    expect(() => parseDav("<!DOCTYPE x>", origin, "")).toThrow();
  });

  it("recognises native Google documents and never accepts a URL as a folder id", () => {
    const file = googleFile({ id: "doc-1", name: "Notes", mimeType: "application/vnd.google-apps.document" });
    expect(file.url).toBe("https://docs.google.com/document/d/doc-1/edit");
    expect(googleDownload(file)).toMatchObject({ name: "Notes.txt", mime: "text/plain", path: "doc-1/export?mimeType=text%2Fplain" });
    expect(() => googleID("https://other.invalid")).toThrow();
    expect(() => googleID("root' or trashed = true")).toThrow();
  });

  it("authenticates both pages of folders and posts an explicit multipart upload to the fixed origin", async () => {
    const result = (id: string, nextPageToken?: string) => Response.json({ files: [{ id, name: id, mimeType: "application/vnd.google-apps.folder" }], nextPageToken });
    mock.request.mockResolvedValueOnce(result("one", "next")).mockResolvedValueOnce(result("two"));
    expect(await listCloudFolders(client, "google")).toEqual([{ id: "one", name: "one" }, { id: "two", name: "two" }]);
    expect(mock.request.mock.calls[1]?.[0]).toContain("pageToken=next");
    expect(mock.request).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\?/), expect.objectContaining({
      credentials: "omit", redirect: "error", headers: { Authorization: "Bearer test-access" },
    }));
    mock.request.mockResolvedValueOnce(Response.json({ id: "up", name: "Notes" }));
    expect((await uploadCloudFile(client, "google", new File(["test"], "Notes"), "one")).id).toBe("up");
    expect(mock.request).toHaveBeenLastCalledWith(expect.stringContaining("https://www.googleapis.com/upload/drive/v3/files?"), expect.objectContaining({ method: "POST", body: expect.any(Blob) }));
  });

  it("uploads only to the account the person confirmed", async () => {
    const file = new File(["test"], "Notes");
    mock.request.mockClear();
    const google = await cloudAccount(client, "google");
    mock.drive.mockReturnValue({ id: "google-2" });
    await expect(uploadCloudFile(client, "google", file, "one", { account: google! })).rejects.toThrow("Drive access changed.");
    mock.drive.mockReturnValue({ id: "google-1" });
    const save = (email: string) => secretVault().setSecret("drive:kdrive", JSON.stringify({ driveID: "12345", email, password: "synthetic", allowChat: false }));
    await save("a@example.com");
    const kdrive = await cloudAccount(client, "kdrive");
    await save("b@example.com");
    await expect(uploadCloudFile(client, "kdrive", file, "", { account: kdrive! })).rejects.toThrow("Drive access changed.");
    expect(mock.request).not.toHaveBeenCalled();
    mock.request.mockResolvedValueOnce(new Response(null, { status: 201 }));
    await save("a@example.com");
    expect((await uploadCloudFile(client, "kdrive", file, "", { account: kdrive! })).id).toBe("Notes");
    await secretVault().setSecret("drive:kdrive", undefined);
  });

  it("kDrive on the Based server: another device changed the account, so nothing is read from or written to the new one", async () => {
    const at = (email: string) => ({ driveID: "12345", email, chat: false, agents: false, signIn: false });
    let kdrive = at("a@example.com"), down = false;
    const files: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (down) throw new Error("offline");
      if (url.endsWith("/connections/v1")) return Response.json({ manage: true, kdrive });
      files.push((init.method ?? "GET") + " " + kdrive.email);
      return new Response("{}");
    });
    try {
      await syncConfig.save({ url: "https://based.test", token: "t" });
      const shown = { account: (await cloudAccount(client, "kdrive"))! };
      expect(shown.account).toContain("a@example.com");
      const file = new File(["test"], "Notes"), entry = { id: "Notes", name: "Notes", folder: false };
      await uploadCloudFile(client, "kdrive", file, "", shown);
      expect(files).toEqual(["POST a@example.com"]);
      kdrive = at("b@example.com");
      await expect(uploadCloudFile(client, "kdrive", file, "", shown)).rejects.toThrow("Drive access changed.");
      await expect(readCloudFile(client, "kdrive", entry, shown)).rejects.toThrow("Drive access changed.");
      await expect(listCloudFiles(client, "kdrive", "", undefined, shown)).rejects.toThrow("Drive access changed.");
      // Ohne Antwort weiß niemand, welches Konto dort liegt.
      kdrive = at("a@example.com");
      await uploadCloudFile(client, "kdrive", file, "", shown);
      down = true;
      await expect(uploadCloudFile(client, "kdrive", file, "", shown)).rejects.toThrow("could not be reached");
      expect(files).toEqual(["POST a@example.com", "POST a@example.com"]);
    } finally { syncConfig.set(undefined); vi.unstubAllGlobals(); }
  });

  it("disconnects kDrive on every device only when that was asked", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      calls.push((init.method ?? "GET") + " " + new URL(url).pathname);
      return Response.json({ manage: true, kdrive: { driveID: "12345", email: "a@example.com", chat: false, agents: false } });
    });
    try {
      await syncConfig.save({ url: "https://based.test", token: "t" });
      await disconnectKDrive(false);
      expect(calls.filter((c) => c.startsWith("DELETE"))).toEqual([]);
      await disconnectKDrive(true);
      expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
    } finally { syncConfig.set(undefined); vi.unstubAllGlobals(); }
  });

  it("E9-004: ein anderes, nur an diesem Gerät eingerichtetes Konto überlebt das Trennen des gemeinsamen", async () => {
    let shared: string | null = "b@example.com";
    const removed: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
      if (init.method === "DELETE") { removed.push(shared!); shared = null; }
      return Response.json({ manage: true, ...(shared ? { kdrive: { driveID: "12345", email: shared, chat: false, agents: false } } : {}) });
    });
    try {
      await secretVault().setSecret("drive:kdrive", JSON.stringify({ driveID: "12345", email: "a@example.com", password: "pw", allowChat: false }));
      await syncConfig.save({ url: "https://based.test", token: "t" });
      const shown = await cloudAccount(client, "kdrive");
      await expect(disconnectKDrive(true, "kdrive:12345:other")).rejects.toThrow("account changed");
      expect(removed).toEqual([]);
      expect(await disconnectKDrive(true, shown)).toBe(true);
      expect(removed).toEqual(["b@example.com"]);
      expect((await kDriveStatus())?.email).toBe("a@example.com");
    } finally { syncConfig.set(undefined); await secretVault().setSecret("drive:kdrive", undefined); vi.unstubAllGlobals(); }
  });

  it("revokes tool access on connection changes and excludes personal kDrive reads in delegated runs", async () => {
    const tools = cloudStorageTools(client, { chat: true });
    expect(tools?.specs.map((s) => s.name)).toEqual(["cloud_drive_list", "cloud_drive_read_text"]);
    mock.drive.mockReturnValueOnce(undefined);
    expect((await tools!.call("cloud_drive_list", { source: "google" })).isError).toBe(true);
    mock.drive.mockReturnValueOnce(undefined);
    expect(cloudStorageTools(client, { project: { status: "active", v: 1, createdAt: 1 } }, true)).toBeUndefined();
  });
});

describe("Google Drive agent access", () => {
  const folders = [{ id: "project", name: "Project" }];
  const scope = { chat: true };
  const source = "google";
  const folderInfo = () => Response.json({ id: "project", trashed: false, mimeType: "application/vnd.google-apps.folder" });
  const listing = () => Response.json({ files: [{ id: "ticket", name: "Ticket.txt", mimeType: "text/plain", modifiedTime: "2026-09-01T09:00:00Z" }] });
  beforeEach(() => {
    vi.stubGlobal("File", NodeFile);
    vi.stubGlobal("Blob", NodeBlob);
    mock.request.mockReset();
    localStorage.clear();
  });
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  it("searches Google names and indexed content, quotes search terms and rejects malformed dates", async () => {
    const tools = cloudStorageTools(client, scope)!;
    const query = "O'Neil\\design";
    const modified_after = "2026-08-25T13:00:00Z";
    mock.request.mockResolvedValueOnce(listing());
    const result = await tools.call("cloud_drive_list", { source, query, modified_after });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("2026-09-01T09:00:00Z");
    const q = new URL(mock.request.mock.calls[0]![0]).searchParams.get("q");
    expect(q).toContain("fullText contains 'O\\'Neil\\\\design'");
    expect(q).toContain("modifiedTime > '2026-08-25T13:00:00.000Z'");
    expect(q).not.toContain("in parents");
    expect((await tools.call("cloud_drive_list", { source, modified_after: "invalid" })).isError).toBe(true);
    expect(mock.request).toHaveBeenCalledTimes(1);
  });

  it("lists only chosen roots, verifies ancestry before reading, and denies a moved file", async () => {
    setGoogleAccess("google-1", { mode: "read", folders });
    const tools = cloudStorageTools(client, scope)!;
    const roots = await tools.call("cloud_drive_list", { source });
    expect(roots.text).toContain("Project");
    expect((await tools.call("cloud_drive_list", { source, folder: "elsewhere" })).isError).toBe(true);
    expect(mock.request).not.toHaveBeenCalled();
    mock.request.mockResolvedValueOnce(folderInfo()).mockResolvedValueOnce(listing()).mockResolvedValueOnce(folderInfo());
    expect((await tools.call("cloud_drive_list", { source, folder: "project", query: "ticket" })).text).toContain("Ticket.txt");
    expect(new URL(mock.request.mock.calls[1]![0]).searchParams.get("q")).toContain("'project' in parents");
    mock.request.mockResolvedValueOnce(Response.json({ id: "ticket", trashed: false, parents: ["private"] }))
      .mockResolvedValueOnce(Response.json({ id: "private", trashed: false }));
    expect((await tools.call("cloud_drive_read_text", { source, id: "ticket" })).isError).toBe(true);
    expect(mock.request).toHaveBeenCalledTimes(5);
    expect(mock.request.mock.calls.some(([url]) => url.includes("alt=media"))).toBe(false);
    setGoogleAccess("google-1", { mode: "read", folders: [] });
    expect((await tools.call("cloud_drive_list", { source })).isError).toBe(true);
    expect(cloudStorageTools(client, scope)).toBeUndefined();
  });

  it("allows an explicit new text file only after confirmation and rechecks access", async () => {
    setGoogleAccess("google-1", { mode: "edit", folders });
    const tools = cloudStorageTools(client, scope)!;
    expect(allowGoogleMcp("google-1")).toBe(false);
    await tools.call("cloud_drive_list", { source });
    const create = () => tools.call("cloud_drive_create_text", { source, folder: "project", name: "Summary.md", text: "Hello" });
    mock.request.mockResolvedValueOnce(folderInfo()).mockResolvedValueOnce(folderInfo()).mockResolvedValueOnce(Response.json({ id: "new", name: "Summary.md" }));
    const action = create();
    await vi.waitFor(() => expect(prompts.current()?.text).toContain("Summary.md"));
    expect(mock.request).toHaveBeenCalledTimes(1);
    prompts.settle(prompts.current()!.id, true);
    expect((await action).text).toContain("Summary.md");
    expect(mock.request.mock.calls.at(-1)?.[1].method).toBe("POST");
    mock.request.mockResolvedValueOnce(folderInfo());
    const cancelled = create();
    await vi.waitFor(() => expect(prompts.current()).toBeTruthy());
    setGoogleAccess("google-1", { mode: "off", folders });
    prompts.settle(prompts.current()!.id, true);
    expect((await cancelled).isError).toBe(true);
    expect(mock.request.mock.calls.filter(([, opts]) => opts.method === "POST")).toHaveLength(1);
  });

  it("denies invalid permissions, account switches and withdrawals while awaiting results", async () => {
    setGoogleAccess("google-1", { mode: "edit", folders: null });
    expect(allowGoogleMcp("google-1")).toBe(true);
    const tools = cloudStorageTools(client, scope)!;
    mock.drive.mockReturnValueOnce({ id: "different" });
    expect((await tools.call("cloud_drive_list", { source })).isError).toBe(true);
    mock.request.mockImplementationOnce(() => {
      localStorage.setItem("based.drive.google.access.v1.google-1", "invalid");
      return listing();
    });
    const result = await tools.call("cloud_drive_list", { source });
    expect(result.isError).toBe(true);
    expect(result.text).not.toContain("Ticket.txt");
    expect(googleAccess("google-1").mode).toBe("off");
    expect(allowGoogleMcp("google-1")).toBe(false);
  });

  it("continues reading long text at Unicode boundaries", async () => {
    const tools = cloudStorageTools(client, scope)!;
    mock.request.mockResolvedValueOnce(listing());
    await tools.call("cloud_drive_list", { source });
    const body = "x".repeat(23999) + "📚end";
    const result = { headers: new Headers(), ok: true, blob: async () => new NodeBlob([body]) };
    mock.request.mockResolvedValue(result);
    const first = await tools.call("cloud_drive_read_text", { source, id: "ticket" });
    expect(JSON.parse(first.text)).toMatchObject({ nextPage: 1, nextOffset: 23999 });
    const last = await tools.call("cloud_drive_read_text", { source, id: "ticket", page: 1, offset: 23999 });
    expect(JSON.parse(last.text)).toMatchObject({ truncated: false, text: "📚end" });
  });

  it("asks the Based server for files when the sign-in lives there and leaves AI to Google's own tools", async () => {
    mock.server.mockReturnValue("read");
    mock.token.mockClear(); mock.request.mockClear();
    mock.file.mockImplementation(async () => Response.json({ files: [{ id: "f1", name: "Offer.pdf", mimeType: "application/pdf" }] }));
    try {
      expect((await listCloudFiles(client, "google")).entries).toMatchObject([{ id: "f1", name: "Offer.pdf" }]);
      expect(mock.file).toHaveBeenCalledWith("google-1", expect.stringMatching(/^\?q=/), undefined);
      expect(mock.token).not.toHaveBeenCalled();
      expect(mock.request).not.toHaveBeenCalled();
      expect(cloudStorageTools(client, { chat: true })).toBeUndefined();
    } finally { mock.server.mockReturnValue(undefined); }
  });
});
