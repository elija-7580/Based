// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIL_FILE_BYTES, MAIL_FILE_COUNT, type MailSendInput, type OutgoingAttachment } from "@based/brain/mail";

export function attachmentProblem(files: readonly Pick<File, "name" | "size">[]): string | undefined {
  if (files.length > MAIL_FILE_COUNT) return "Attach up to " + MAIL_FILE_COUNT + " files per message.";
  if (files.some(f => !f.name || f.name.length > 255)) return "Choose a file with a name of 1 to 255 characters.";
  if (files.reduce((bytes, f) => bytes + f.size, 0) > MAIL_FILE_BYTES) return "Attachments must total 15 MiB or less.";
  return undefined;
}

/** Keep only File objects while editing. Encode after an explicit Save or Send, never on selection. */
export async function attachFiles(input: MailSendInput, files: readonly File[]): Promise<MailSendInput> {
  const problem = attachmentProblem(files);
  if (problem) throw new Error(problem);
  const attachments: OutgoingAttachment[] = [];
  for (const file of files) {
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(await file.arrayBuffer()); }
    catch { throw new Error("Cannot read " + file.name + ". Remove it and choose it again."); }
    if (bytes.length !== file.size) throw new Error("The file changed. Choose " + file.name + " again.");
    // A multiple of three keeps base64 padding at the end. Bound the argument list for WebKit.
    const parts: string[] = [];
    const chunk = 3 * 8192;
    for (let i = 0; i < bytes.length; i += chunk) parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + chunk))));
    attachments.push({ filename: file.name, contentType: file.type || "application/octet-stream", base64: parts.join("") });
  }
  return attachments.length ? { ...input, attachments } : input;
}

export function emlFilename(subject: string): string {
  const title = subject.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().replace(/^[.\s]+/, "");
  return (Array.from(title).slice(0, 60).join("").trim() || "message") + ".eml";
}
