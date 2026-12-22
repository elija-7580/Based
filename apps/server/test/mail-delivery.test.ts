// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { httpMailApi, type DeliveryRequest } from "@based/brain/mail";
import { openNodeDatabase } from "@based/sync/node";
import { classifyError } from "../src/mail/imap-transport.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { parseMail } from "../src/mail/message.js";
import { accountInput, connected, makeService, ME, until } from "./mail-helpers.js";
import { startApp, TOKEN } from "./helpers.js";

const directories: string[] = [];
const opened: { close(): Promise<void> }[] = [];
function files() {
  const dir = mkdtempSync(join(tmpdir(), "based-delivery-"));
  directories.push(dir);
  return { file: join(dir, "mail.sqlite"), keyFile: join(dir, "mail.key") };
}
afterEach(async () => {
  for (const service of opened.splice(0)) await service.close();
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});
const zone = "Europe/Vienna";
const request = (accountId: string): DeliveryRequest => ({
  id: randomUUID(), timing: { delay: 10, zone },
  input: {
    accountId, to: [{ address: "ann@example.org" }], cc: [], bcc: [{ address: "copy@example.org" }],
    subject: "Private subject", text: "Private body\nSigned", html: "<p>Private body</p><b>Signed</b>",
    attachments: [{ filename: "hello.txt", contentType: "text/plain", base64: "SGVsbG8=" }],
  },
});
async function fixture() {
  const { file, keyFile } = files(), db = openNodeDatabase(file);
  let now = Date.UTC(2026, 11, 30, 10);
  const options = { db, keyFile, now: () => now };
  const { service, box, account, transport } = await connected(options);
  opened.push(service);
  return {
    service, db, box, transport, account, job: request(account.id), advance: (ms: number) => { now += ms; },
    restart: async () => {
      await service.close();
      const { service: second } = makeService({ ...options, db: openNodeDatabase(file), transport });
      opened.push(second);
      return second.delivery;
    },
  };
}

describe("Owner scheduled mail", () => {
  it("automatically dispatches on the server timer while the client is closed", async () => {
    const { service, job, advance, box } = await fixture();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const run = vi.spyOn(service.delivery, "flush");
      await service.delivery.enqueue(job);
      advance(9999);
      await vi.advanceTimersByTimeAsync(9999);
      expect(run).not.toHaveBeenCalled();
      advance(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(run).toHaveBeenCalledOnce();
      await run.mock.results[0]!.value;
      expect(box.sent).toHaveLength(1);
    } finally {
      await service.delivery.stop();
      vi.useRealTimers();
    }
  });

  it("uses one immutable encrypted job per request and restores it on restart", async () => {
    const { service, db, box, job, advance, restart } = await fixture();
    const q = service.delivery;
    const entries = await Promise.all([q.enqueue(job), q.enqueue(job)]);
    expect(entries[0]).toEqual(entries[1]);
    expect((await service.accounts())[0]?.delivery).toEqual({ pending: 1, attention: 0 });
    await expect(q.enqueue({ ...job, input: { ...job.input, subject: "changed" } })).rejects.toMatchObject({ status: 409 });
    const row = db.all("SELECT * FROM mail_delivery")[0]!;
    for (const blob of [row.payload, row.summary]) {
      expect(blob).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(blob as Uint8Array).toString()).not.toMatch(/Private|ann@example|hello.txt/);
    }
    advance(9999);
    await q.flush();
    expect(box.sent).toHaveLength(0);
    const restored = await restart();
    advance(1);
    await Promise.all([restored.flush(), restored.flush()]);
    expect((await restored.enqueue(job)).state).toBe("sent");
    await expect(restored.cancel(job.id)).rejects.toMatchObject({ status: 409 });
    await expect(restored.copy(job.id)).rejects.toMatchObject({ status: 409 });
    expect(box.sent).toHaveLength(1);
    expect(box.sent[0]!.to).toEqual(["ann@example.org", "copy@example.org"]);
    expect(box.sent[0]!.raw.toString()).not.toContain("copy@example.org");
    const parsed = await parseMail(box.sent[0]!.raw);
    expect(parsed.text).toContain("Private body");
    expect(parsed.html).toContain("<b>Signed</b>");
    expect(parsed.attachments[0]?.filename).toBe("hello.txt");
  });

  it("cancels before the claim, allows restoring a complete draft and forgets removed accounts", async () => {
    const { service, box, job, advance, account } = await fixture();
    const q = service.delivery;
    await q.enqueue(job);
    await q.cancel(job.id);
    await q.cancel(job.id);
    expect(await q.copy(job.id)).toEqual(job.input);
    advance(10_000);
    await q.flush();
    expect(box.sent).toHaveLength(0);
    expect((await q.enqueue(job)).state).toBe("cancelled");
    await q.enqueue(request(account.id));
    await service.removeAccount(account.id);
    expect(await q.list()).toEqual([]);
  });

  it("does not resend when SMTP accepted a message and then disconnected", async () => {
    const { service, box, job, advance, transport, restart } = await fixture();
    const q = service.delivery;
    const send = transport.sendMail.bind(transport);
    vi.spyOn(transport, "sendMail").mockImplementation(async (creds, message) => {
      await expect(q.cancel(job.id)).rejects.toMatchObject({ status: 409 });
      await send(creds, message);
      throw new Error("simulated lost acknowledgement");
    });
    await q.enqueue(job);
    advance(10_000);
    await q.flush();
    const restored = await restart();
    await restored.flush();
    expect(await restored.list()).toMatchObject([{ state: "uncertain" }]);
    await expect(restored.copy(job.id)).rejects.toMatchObject({ status: 409 });
    expect(box.sent).toHaveLength(1);
  });

  // Abnahme D2: vorher stand nach einer ausdrücklichen Ablehnung (Postfach voll) „Delivery is uncertain“ da.
  it("marks an explicit SMTP rejection as failed with the reason and keeps the message editable", async () => {
    const { service, box, job, advance, transport } = await fixture();
    const q = service.delivery;
    vi.spyOn(transport, "sendMail").mockImplementation(async () => {
      throw classifyError(Object.assign(new Error("Can't send mail - all recipients were rejected: 552 5.2.2 Mailbox full"), { code: "EENVELOPE", responseCode: 552, response: "552 5.2.2 Mailbox full", rejected: ["ann@example.org"] }), "smtp");
    });
    await q.enqueue(job);
    advance(10_000);
    await q.flush();
    const [entry] = await q.list();
    expect(entry).toMatchObject({ state: "failed" });
    expect(entry!.reason).toBe("The mailbox of ann@example.org is full, so the message was not accepted. Nothing was sent. Reach them another way or try again later.");
    expect(box.sent).toHaveLength(0);
    // Die unversendete Nachricht lässt sich als Kopie zurückholen und ändern.
    expect((await q.copy(job.id)).subject).toBe("Private subject");
  });
  it("never reclaims interrupted jobs or sends stale messages", async () => {
    const { service, db, box, job, advance, restart } = await fixture();
    await service.delivery.enqueue(job);
    db.run("UPDATE mail_delivery SET state='sending'");
    await service.delivery.enqueue(request(job.input.accountId));
    advance(20 * 60_000);
    const q = await restart();
    await q.flush();
    expect((await q.list()).map(e => e.state).sort()).toEqual(["failed", "uncertain"]);
    expect(box.sent).toHaveLength(0);
    advance(8 * 86_400_000);
    expect(await q.list()).toEqual([]);
    expect((await q.enqueue(job)).state).toBe("uncertain");
  });

  it("checks account status before SMTP and can safely recover the unsent message", async () => {
    const { service, box, job, advance } = await fixture();
    await service.delivery.enqueue(job);
    await service.updateAccount(job.input.accountId, { paused: true });
    advance(10_000);
    await service.delivery.flush();
    expect(await service.delivery.list()).toMatchObject([{ state: "failed" }]);
    expect(await service.delivery.copy(job.id)).toEqual(job.input);
    expect(box.sent).toHaveLength(0);
  });

  it("retries an unsent message unchanged and lets a failed one be dismissed", async () => {
    const { service, box, job, advance } = await fixture();
    await service.delivery.enqueue(job);
    await service.updateAccount(job.input.accountId, { paused: true });
    advance(10_000);
    await service.delivery.flush();
    expect((await service.accounts())[0]?.delivery).toEqual({ pending: 0, attention: 1 });
    await service.updateAccount(job.input.accountId, { paused: false });
    await until(async () => (await service.accounts())[0]?.state === "connected", "reconnect");
    expect(await service.delivery.retry(job.id)).toMatchObject({ state: "queued", subject: "Private subject" });
    expect((await service.accounts())[0]?.delivery).toEqual({ pending: 1, attention: 0 });
    advance(6_000);
    await service.delivery.flush();
    expect(await service.delivery.list()).toMatchObject([{ state: "sent" }]);
    expect(box.sent).toHaveLength(1);
    await expect(service.delivery.retry(job.id)).rejects.toMatchObject({ status: 409 });

    const second = request(job.input.accountId);
    await service.delivery.enqueue(second);
    await service.updateAccount(job.input.accountId, { paused: true });
    advance(10_000);
    await service.delivery.flush();
    await service.delivery.dismiss(second.id);
    expect((await service.accounts())[0]?.delivery).toEqual({ pending: 0, attention: 0 });
    expect(await service.delivery.copy(second.id)).toEqual(second.input);
  });

  it("disables scheduling on ephemeral servers", async () => {
    const { service, account } = await connected();
    opened.push(service);
    expect(account.delivery).toBeUndefined();
    await expect(service.delivery.enqueue(request(account.id))).rejects.toMatchObject({ status: 503 });
  });

  it("exposes signed drafts through owner HTTP routes and rejects invalid times", async () => {
    const transport = new FakeMailTransport(), box = transport.mailbox(ME);
    const app = await startApp({ mail: { ...files(), transport } });
    opened.push(app);
    const api = httpMailApi({ url: app.url, token: TOKEN });
    const q = api.delivery!, account = await api.addAccount(accountInput()), job = request(account.id);
    await expect(q.enqueue({ ...job, timing: { at: Date.now(), zone } })).rejects.toMatchObject({ status: 400 });
    await expect(q.enqueue({ ...job, timing: { delay: 30, zone: "Invalid/Zone" } })).rejects.toMatchObject({ status: 400 });
    const at = Date.now() + 86_400_000;
    expect(await q.enqueue({ ...job, timing: { at, zone } })).toMatchObject({ at, zone, recipients: 2, files: 1 });
    expect(await q.list()).toMatchObject([{ id: job.id, state: "queued" }]);
    await q.cancel(job.id);
    expect(await q.copy(job.id)).toEqual(job.input);
    expect(box.sent).toHaveLength(0);
  });
});
