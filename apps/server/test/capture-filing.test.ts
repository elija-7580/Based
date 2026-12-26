// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { derivedID, MemoryPersistence, WorkspaceStore } from "@based/core";
import { getRecord, ModelEngine, NOTIFICATION_TYPE, saveQuickCapture, updateRecord, type NotificationData } from "@based/brain";
import { openNodeDatabase } from "@based/sync/node";
import { AssetStore } from "../src/assets.js";
import { CaptureTriage } from "../src/capture-triage.js";
import { filingName } from "../src/capture-filing.js";
import { approvedCloudFolders, type CloudSource } from "../src/cloud-folders.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { get, post, startApp } from "./helpers.js";

const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); cleanups.length = 0; });
const pdf = Buffer.from("%PDF-1.5\nExample\n%%EOF");
const digest = (content: Buffer) => createHash("sha256").update(content).digest("hex");
const attachment = { id: digest(pdf), name: "original.pdf", mime: "application/pdf", size: pdf.length };
const response = JSON.stringify({ category: "Invoice", summary: "A new invoice.", filename: "Studio April", folder: "Other project" });

async function fixture() {
  let clock = 1_800_000_000_000;
  const dir = mkdtempSync(join(tmpdir(), "based-filing-"));
  const folder = join(dir, "Invoices");
  mkdirSync(folder);
  const source: CloudSource = async () => [{ path: folder, provider: "icloud", approval: "a" }];
  const root = (await approvedCloudFolders(source))[0]!.id;
  const db = openNodeDatabase(":memory:");
  cleanups.push(() => { db.close(); rmSync(dir, { force: true, recursive: true }); });
  const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
  const assets = new AssetStore(join(dir, "assets"));
  const model = { label: "tests/model", textOnlyOnce: vi.fn(async () => response) };
  const start = () => {
    const triage = new CaptureTriage({ db, store, imageText: () => undefined, now: () => clock, interval: 600_000,
      ledger: new EffectLedger(db), filing: { source, assets }, model });
    cleanups.push(() => triage.stop());
    return triage;
  };
  const triage = start();
  const id = (item: string) => derivedID("capture-inbox-v1", "share", item);
  const note = (item: string) => getRecord<NotificationData>(store, NOTIFICATION_TYPE, id(item))!.data;
  const capture = (item: string, file = attachment) => saveQuickCapture(store, { source: "share", id: item, at: ++clock, asset: file });
  const upload = (bytes = pdf) => assets.write(digest(bytes), 0, bytes.length, bytes);
  return { folder, source, root, store, model, start, id, note, capture, upload, triage, filing: triage.filing!, assets,
    advance: (ms: number) => { clock += ms; } };
}

describe("server-only automatic filing rules", () => {
  it("requires active consent, processes only new captures and keeps the original", async () => {
    const f = await fixture();
    expect(await f.filing.add("Invoice", f.root)).toBe(false);
    f.triage.configure(true, f.model.label);
    await f.upload();
    f.capture("old");
    f.advance(10);
    expect(await f.filing.add("Invoice", f.root)).toBe(true);
    expect(await f.filing.add("Invoice", f.root)).toBe(false);
    await f.triage.cycle();
    expect(readdirSync(f.folder)).toEqual([]);
    const page = f.capture("new");
    await f.triage.cycle();
    expect(f.note("new").captureFiling).toEqual({ status: "copied", filename: "Studio April.pdf", folder: "Invoices" });
    expect(readFileSync(join(f.folder, "Studio April.pdf"))).toEqual(pdf);
    expect(readFileSync(f.assets.locate(attachment.id)!.path)).toEqual(pdf);
    expect(f.store.children("b:" + page)).toHaveLength(1);
    expect(f.note("new").captureFile).toEqual(attachment);
    f.triage.stop();
    await f.start().cycle();
    expect(readdirSync(f.folder)).toEqual(["Studio April.pdf"]);
    expect(f.model.textOnlyOnce).toHaveBeenCalledTimes(2);
  });

  it("does not overwrite, accept model paths or disguise other file types", async () => {
    const f = await fixture();
    f.triage.configure(true, f.model.label);
    await f.filing.add("Invoice", f.root);
    writeFileSync(join(f.folder, "Studio April.pdf"), "existing");
    await f.upload();
    f.capture("collision");
    await f.triage.cycle();
    expect(f.note("collision").captureFiling?.status).toBe("failed");
    expect(readFileSync(join(f.folder, "Studio April.pdf"), "utf8")).toBe("existing");
    const fake = Buffer.from("not a PDF");
    await f.upload(fake);
    f.capture("bad", { ...attachment, id: digest(fake), size: fake.length });
    await f.triage.cycle();
    expect(f.note("bad").captureFiling?.reason).toContain("format");
    expect(filingName(attachment, "../escape.pdf")).toBeUndefined();
    expect(filingName(attachment, "harmless.app.pdf")).toBeUndefined();
    expect(filingName({ ...attachment, name: "script.exe" }, "safe.pdf")).toBeUndefined();
    expect(filingName({ ...attachment, mime: "text/html" }, "safe.pdf")).toBeUndefined();
  });

  it("retries a missing asset after restart without another model call", async () => {
    const f = await fixture();
    f.triage.configure(true, f.model.label);
    await f.filing.add("Invoice", f.root);
    f.capture("later");
    await f.triage.cycle();
    expect(f.note("later").captureFiling?.status).toBe("pending");
    f.triage.stop();
    await f.upload();
    f.advance(31_000);
    const recovered = f.start();
    await Promise.all([recovered.cycle(), recovered.cycle()]);
    expect(f.note("later").captureFiling?.status).toBe("copied");
    expect(f.model.textOnlyOnce).toHaveBeenCalledOnce();
  });

  it("revokes pending jobs and never trusts a synced classification or a relinked asset", async () => {
    const f = await fixture();
    f.triage.configure(true, f.model.label);
    await f.filing.add("Invoice", f.root);
    f.capture("revoked");
    await f.triage.cycle();
    f.triage.configure(false, undefined);
    expect(f.note("revoked").captureFiling?.status).toBe("failed");
    f.advance(31_000);
    await f.upload();
    f.triage.configure(true, f.model.label);
    expect(await f.filing.rules()).toEqual([]);
    await f.filing.add("Invoice", f.root);
    f.capture("forged");
    f.capture("mismatch");
    f.store.transact("Imported changes", (tx) => {
      updateRecord<NotificationData>(tx, NOTIFICATION_TYPE, f.id("forged"), (n) => {
        n.captureSummaryBy = f.model.label;
        n.captureSuggestion = { filename: "fake.pdf" };
        n.body = "Invoice · New";
      });
      updateRecord<NotificationData>(tx, NOTIFICATION_TYPE, f.id("mismatch"), (n) => { n.captureFile!.id = "a".repeat(64); });
    });
    await f.triage.cycle();
    expect(f.note("mismatch").captureFiling).toBeUndefined();
    expect(readdirSync(f.folder)).toEqual([]);
  });

  it("continues after a stop between the journal and the workspace", async () => {
    const f = await fixture();
    f.triage.configure(true, f.model.label);
    await f.filing.add("Invoice", f.root);
    await f.upload();
    // Stopped after the classification was written, before the job was queued.
    f.filing.enqueue = () => { throw Error("stopped"); };
    f.capture("queued");
    await f.triage.cycle();
    expect(f.note("queued").captureSummaryBy).toBe(f.model.label);
    f.triage.stop();
    const second = f.start();
    await second.cycle();
    expect(f.note("queued").captureFiling?.status).toBe("copied");
    expect(readdirSync(f.folder)).toEqual(["Studio April.pdf"]);

    // Stopped after the result was journalled, before the receipt was written.
    rmSync(join(f.folder, "Studio April.pdf"));
    const receipt = second.filing!["receipt"].bind(second.filing);
    second.filing!["receipt"] = (job, status, reason) => { if (status === "pending") receipt(job, status, reason); };
    f.capture("written");
    await second.cycle();
    expect(f.note("written").captureFiling?.status).toBe("pending");
    second.stop();
    await f.start().cycle();
    expect(f.note("written").captureFiling).toEqual({ status: "copied", filename: "Studio April.pdf", folder: "Invoices" });
    expect(readdirSync(f.folder)).toEqual(["Studio April.pdf"]);
    expect(f.model.textOnlyOnce).toHaveBeenCalledTimes(2);
  });

  it("limits delayed sync attempts, and never retries a revoked or expired job", async () => {
    const f = await fixture();
    f.triage.configure(true, f.model.label);
    await f.filing.add("Invoice", f.root);
    f.capture("expired");
    await f.triage.cycle();
    for (let i = 0; i < 7; i++) {
      f.advance(3_600_000);
      await f.triage.cycle();
    }
    expect(f.note("expired").captureFiling?.status).toBe("failed");
    f.capture("cancelled");
    await f.triage.cycle();
    f.filing.revoke("Invoice");
    await f.upload();
    await f.filing.add("Invoice", f.root);
    f.advance(3_600_000);
    await f.triage.cycle();
    expect(f.note("cancelled").captureFiling?.status).toBe("failed");
    expect(f.model.textOnlyOnce).toHaveBeenCalledTimes(2);
    expect(readdirSync(f.folder)).toEqual([]);
  });

  it("never follows a model-selected folder and accepts an original image only on a matching page", async () => {
    const f = await fixture();
    const bytes = Buffer.from("89504e470d0a1a0a00000000", "hex");
    await f.upload(bytes);
    f.triage.configure(true, f.model.label);
    await f.filing.add("Invoice", f.root);
    saveQuickCapture(f.store, { source: "share", id: "photo", at: 1_800_000_000_001, text: "Invoice",
      asset: { id: digest(bytes), size: bytes.length, name: "Scan.PNG", mime: "image/png" } });
    f.advance(100);
    await f.triage.cycle();
    expect(f.note("photo").captureFiling?.filename).toBe("Studio April.png");
    expect(readdirSync(f.folder)).toEqual(["Studio April.png"]);
  });

  it("only the primary owner can confirm a rule for an already approved root", async () => {
    const f = await fixture();
    const projectModel = new ModelEngine({ model: "m", provider: { id: "test", displayName: "Test", models: ["m"], stream: vi.fn() } });
    const app = await startApp({ projectModel, cloudRoots: f.source });
    cleanups.push(() => app.close());
    const route = app.url + "/agents/v1/capture-filing";
    const device = await post(app.url + "/devices", { name: "Browser" });
    const body = { action: "add", category: "Invoice", root: f.root, confirmed: true };
    expect((await post(route, body)).status).toBe(409);
    await post(app.url + "/agents/v1/capture-triage", { enabled: true, model: "test/m" });
    expect((await post(route, body, { Authorization: "Bearer " + device.body!.token })).status).toBe(403);
    expect((await post(route, { ...body, confirmed: false })).status).toBe(400);
    expect((await post(route, { ...body, root: f.folder })).status).toBe(409);
    expect((await post(route, body)).status).toBe(200);
    expect((await get(route)).body!.rules).toHaveLength(1);
    expect((await post(route, { action: "remove", category: "Invoice" })).body!.rules).toEqual([]);
  });
});
