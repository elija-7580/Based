// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { listCloudFolders, parseDav, uploadCloudFile } from "./cloud.js";
import { davChild, fileURLPath, googleDownload, googleFile, googleID, kDriveOrigin } from "./cloudTypes.js";
import { driveRouteFromHash, driveRouteToHash } from "./route.js";
import type { StoreClient } from "../worker/client.js";
import { cloudStorageTools } from "./cloudTools.js";

const mock = vi.hoisted(() => ({
  request: vi.fn(),
  token: vi.fn(async () => "test-access"),
  drive: vi.fn((): { id: string } | undefined => ({ id: "google-1" })),
}));
vi.mock("../connections/oauth.js", () => ({ oauthFetch: async () => mock.request }));
vi.mock("../chat/mcp.js", () => ({ mcpRuntime: () => ({ googleDrive: mock.drive, googleDriveToken: mock.token }) }));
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

  it("revokes tool access on connection changes and excludes personal kDrive reads in delegated runs", async () => {
    const tools = cloudStorageTools(client, { chat: true });
    expect(tools?.specs.map((s) => s.name)).toEqual(["cloud_drive_list", "cloud_drive_read_text"]);
    mock.drive.mockReturnValueOnce(undefined);
    expect((await tools!.call("cloud_drive_list", { source: "google" })).isError).toBe(true);
    mock.drive.mockReturnValueOnce(undefined);
    expect(cloudStorageTools(client, { project: { status: "active", v: 1, createdAt: 1 } }, true)).toBeUndefined();
  });
});
