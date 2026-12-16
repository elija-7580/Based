// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { MAIL_FILE_BYTES } from "@based/brain/mail";
import { attachmentProblem, attachFiles, emlFilename } from "./attachments.js";

it("handles binary chunk boundaries and rejects oversized selections before reading", async () => {
  const bytes = new Uint8Array(50_003).map((_, i) => i % 256);
  const file = new File([bytes], "Übersicht.bin");
  const payload = await attachFiles({ accountId: "a", text: "Test", to: [], subject: "" }, [file]);
  expect(payload.attachments?.[0]).toEqual({ filename: file.name, contentType: "application/octet-stream", base64: Buffer.from(bytes).toString("base64") });
  expect(attachmentProblem([file, { name: "b", size: MAIL_FILE_BYTES }])).toContain("15 MiB");
  expect(attachmentProblem(Array(21).fill(file))).toContain("20 files");
  expect(emlFilename("../../hello: World\n")).toBe("hello World.eml");
  expect(emlFilename("   ")).toBe("message.eml");
});
