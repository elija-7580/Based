// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { httpMailApi, MAIL_IMPORT_FOLDER, mboxRecord, splitMailArchive } from "@based/brain/mail";
import { describe, expect, it } from "vitest";
import { prepareImport } from "../src/mail/archive.js";
import { FakeMailTransport, MailTransportError } from "../src/mail/index.js";
import { auth, post, startApp, TOKEN } from "./helpers.js";
import { accountInput, connected, ME, until } from "./mail-helpers.js";

const eml = (id: string, body = "Hello\r\n") => [
  "From: Archive <archive@example.org>", "To: me@example.org", "Subject: Test " + id,
  "Date: Sat, 14 Nov 2026 10:00:00 +0000", ...(id ? ["Message-ID: <" + id + "@example.org>"] : []), "", body,
].join("\r\n");
const encode = (s: string) => Buffer.from(s, "latin1").toString("base64");
const target = { email: ME, path: MAIL_IMPORT_FOLDER, create: true };

describe("Mail archives", () => {
  it("round-trips quoted envelope lines, CRLF, an empty body and non-UTF8 bytes", () => {
    const messages = [eml("a", "From x\r\n>From y\r\n>>From z\r\nCaf\xe9\r\n"), eml("b", ""), eml("c")];
    const mbox = messages.map(m => mboxRecord(m, new Date("2026-10-07T10:00:00Z"))).join("");
    expect(mbox).toMatch(/^From MAILER-DAEMON Wed Oct 07 10:00:00 2026\n/);
    expect(splitMailArchive(mbox).map(m => m.raw)).toEqual(messages);
    expect(splitMailArchive(messages[0]!)[0]!.raw).toBe(messages[0]);
    expect(splitMailArchive(mbox.replaceAll("\r\n", "\n"))).toHaveLength(3);
  });

  it("rejects malformed headers, invalid IDs, NUL bytes, excess messages and non-canonical input", () => {
    for (const bad of ["", "just a document", "From test\n\n", eml("id") + "\0", eml("x").replace("Subject:", "Message-ID:")]) {
      expect(() => splitMailArchive(bad)).toThrow();
    }
    expect(() => prepareImport(["!!" + encode(eml("x"))])).toThrow();
    expect(() => splitMailArchive(mboxRecord(eml("x"), new Date()).repeat(201))).toThrow();
    expect(() => prepareImport(Array(201).fill(encode(eml("x"))))).toThrow();
  });

  it("imports only after confirmation, preserves MIME, checks the remote folder and exports the selected originals", async () => {
    const transport = new FakeMailTransport();
    const box = transport.mailbox(ME);
    box.addFolder("Outbox");
    const app = await startApp({ mail: { transport } });
    try {
      const api = httpMailApi({ url: app.url, token: TOKEN });
      const account = await api.addAccount(accountInput());
      await until(async () => (await api.accounts())[0]?.state === "connected");
      const url = app.url + "/mail/v1/archive/";
      const mime = eml("one").replace("\r\n\r\nHello", [
        "", "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=part", "", "--part", "Content-Type: text/html", "",
        "<p>Hello</p><script>alert(1)</script><img src=\"https://example.org/track\">",
        "--part", "Content-Type: application/octet-stream", 'Content-Disposition: attachment; filename="a.bin"',
        "Content-Transfer-Encoding: base64", "", "AAH/Ag==", "--part--",
      ].join("\r\n"));
      const input = { ...target, accountId: account.id, confirmed: true, messages: [encode(mime), encode(eml("")), encode(mime)] };
      for (const patch of [{ confirmed: false }, { confirmed: undefined }, { email: "wrong@example.org" }, { path: "INBOX" }, { path: "Drafts" },
        { path: "Outbox" }, { path: "unknown" }, { messages: [encode(mime), encode("not mail")] }]) {
        expect((await post(url + "import", { ...input, ...patch })).status).toBeGreaterThanOrEqual(400);
      }
      expect(box.folders.has(target.path)).toBe(false);
      const responses = await Promise.all([post(url + "import", input), post(url + "import", input)]);
      expect(responses.map(r => r.body?.imported).sort()).toEqual([0, 2]);
      expect(responses.map(r => r.body?.duplicates).sort()).toEqual([1, 3]);
      const stored = box.folder(target.path).messages;
      expect(stored).toHaveLength(2);
      expect(stored[0]!.raw.toString("latin1")).toBe(mime);
      expect(stored[1]!.raw.toString("latin1")).toContain("@import.based.invalid>");
      expect(stored.every(m => m.flags.has("\\Seen"))).toBe(true);
      expect(box.sent).toHaveLength(0);
      expect(box.folder("INBOX").messages).toHaveLength(0);
      const list = await api.threads({ accountId: account.id, folder: target.path });
      const ids = list.threads.flatMap(row => row.messageIds);
      expect(ids).toHaveLength(2);
      const message = await api.message(list.threads.find(row => row.subject === "Test one")!.messageIds[0]!);
      expect(message.html).not.toContain("<script");
      expect(message.attachments[0]?.filename).toBe("a.bin");
      const response = await fetch(url + "export", { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("application/mbox");
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(splitMailArchive(Buffer.from(await response.arrayBuffer()).toString("latin1")).map(row => row.raw)).toContain(mime);
      expect((await post(url + "export", { ids: [ids[0], "missing"] })).status).toBe(404);
      box.resetValidity(target.path);
      expect((await post(url + "export", { ids })).status).toBe(404);
      expect(box.sent).toHaveLength(0);
    } finally { await app.close(); }
  });

  it("reports partial APPEND failures and safely resumes beyond the cached window", async () => {
    const { service, box, transport, account } = await connected({ folderLimit: 1 });
    try {
      let calls = 0;
      transport.fail = step => step === "append" && ++calls === 2 ? new MailTransportError("rejected", "imap") : undefined;
      const input = { ...target, accountId: account.id };
      const messages = ["a", "b", "c"].map(id => encode(eml(id)));
      expect(await service.importMailbox(input, messages)).toMatchObject({ imported: 1, remaining: 2, warning: expect.any(String) });
      expect(await service.importMailbox(input, messages)).toEqual({ imported: 2, duplicates: 1, remaining: 0 });
      expect(await service.importMailbox(input, messages)).toEqual({ imported: 0, duplicates: 3, remaining: 0 });
      expect(box.folder(target.path).messages).toHaveLength(3);
      expect(box.sent).toHaveLength(0);
    } finally { await service.close(); }
  });
});
