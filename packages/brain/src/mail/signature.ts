// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Signaturen. Eine Signatur hat immer eine Textfassung und, für das Branding, auf Wunsch eine HTML-Fassung.
// Sie steht unter dem eigenen Text und über dem Zitat. Wer sendet (App, Werkzeuge `mail_draft` / `mail_send`), baut
// hier beide Fassungen der Nachricht; der Server bereinigt das HTML und verschickt multipart/alternative.
import { htmlToText } from "./text.js";
import type { MailAccount, MailSignature } from "./types.js";

export const SIGNATURE_CONTEXTS = [
  { id: "signature", label: "Default" },
  { id: "replySignature", label: "Replies" },
  { id: "forwardSignature", label: "Forwards" },
] as const;
export type SignatureSlot = typeof SIGNATURE_CONTEXTS[number]["id"];

export function signatureSlot(account: MailAccount | undefined, mode: "new" | "reply" | "replyAll" | "forward"): SignatureSlot {
  const slot = mode === "new" ? "signature" : mode === "forward" ? "forwardSignature" : "replySignature";
  return hasSignature(account?.[slot]) ? slot : "signature";
}

/** Größte Signatur (Text und HTML zusammen, in Zeichen bzw. Bytes) – reicht für ein Logo als data:-Bild. */
export const MAIL_SIGNATURE_LIMIT = 200_000;

/** Textfassung einer HTML-Signatur, damit auch Empfänger ohne HTML etwas Lesbares bekommen. */
export function signatureTextFromHtml(html: string): string {
  return htmlToText(html).replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** Hat das Konto eine Signatur, die etwas zeigt? */
export function hasSignature(signature: MailSignature | null | undefined): signature is MailSignature {
  return !!signature && !!(signature.text.trim() || signature.html?.trim());
}

// Dieselben Marken, die `replyDraft` (reply.ts) erzeugt: „On … wrote:“ vor zitierten Zeilen und der Kopf einer
// Weiterleitung. Wer dort etwas ändert, ändert es hier mit (Test: `splitDraftText` mit der Ausgabe von `replyDraft`).
const ATTRIBUTION = /^On .+ wrote:$/;
const FORWARDED = /^-{5,} Forwarded message -{5,}$/;

/**
 * Text eines Entwurfs in den eigenen Teil und das Zitat teilen (ab „On … wrote:“ bzw. dem Kopf der Weiterleitung).
 * Ohne Marke ist alles eigener Text.
 */
export function splitDraftText(text: string): { text: string; quoted: string } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FORWARDED.test(line) || (ATTRIBUTION.test(line) && (lines[i + 1] ?? "").startsWith(">"))) {
      return { text: lines.slice(0, i).join("\n").replace(/\s+$/, ""), quoted: lines.slice(i).join("\n").replace(/\s+$/, "") };
    }
  }
  return { text: text.replace(/\r\n?/g, "\n").replace(/\s+$/, ""), quoted: "" };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]!);
const lineBreaks = (s: string) => s.split("\n").map(esc).join("<br>");
/** Absätze an Leerzeilen, Zeilenumbrüche als `<br>`. */
const paragraphs = (s: string) => s.split(/\n{2,}/).filter((p) => p.trim()).map((p) => `<p>${lineBreaks(p)}</p>`).join("");

/** Das Zitat als HTML: die Zeile „On … wrote:“ davor, der Rest (eine Ebene „> “ weniger) in einem `<blockquote>`. */
function quotedHtml(quoted: string): string {
  const lines = quoted.split("\n");
  let head = "";
  if (ATTRIBUTION.test(lines[0] ?? "")) head = `<p>${esc(lines.shift()!)}</p>`;
  const inner = lines.map((l) => l.replace(/^> ?/, "")).join("\n").replace(/^\n+|\s+$/g, "");
  return `${head}<blockquote>${lineBreaks(inner)}</blockquote>`;
}

/**
 * Nachricht mit Signatur: eigener Text, Leerzeile, „-- “, Signatur, dann das Zitat. `html` gibt es nur, wenn die
 * Signatur eine HTML-Fassung hat – dann ist es die ganze Nachricht (Text als Absätze, Signatur, Zitat als
 * `<blockquote>`). Ohne Signatur bleibt es beim Text (eigener Teil, Leerzeile, Zitat). Mit `parts.html` (eigener Teil mit
 * Formatierung, schon bereinigt) gibt es die HTML-Fassung immer; eine reine Text-Signatur steht dann als Absatz darin.
 */
export function withSignature(parts: { text: string; quoted?: string | undefined; html?: string | undefined }, signature: MailSignature | null | undefined): { text: string; html?: string } {
  const own = parts.text.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  const quoted = (parts.quoted ?? "").replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  const blocks = own ? [own] : [];
  // Eigener Teil mit Formatierung (fett, Listen, Links): dann gibt es immer eine HTML-Fassung, auch ohne HTML-Signatur.
  const ownHtml = parts.html?.trim();
  if (!hasSignature(signature)) {
    if (quoted) blocks.push(quoted);
    const plain = blocks.join("\n\n") + (quoted ? "\n" : "");
    return ownHtml ? { text: plain, html: `<div>${ownHtml}${quoted ? quotedHtml(quoted) : ""}</div>` } : { text: plain };
  }
  const html = signature.html?.trim();
  const sigText = signature.text.trim() || (html ? signatureTextFromHtml(html) : "");
  // „-- “ (mit Leerzeichen) ist die übliche Trennzeile: Mailprogramme erkennen daran die Signatur.
  if (sigText) blocks.push(`-- \n${sigText}`);
  if (quoted) blocks.push(quoted);
  const text = blocks.join("\n\n") + (quoted ? "\n" : "");
  if (!html && !ownHtml) return { text };
  const sig = html ?? (sigText ? `<p>-- <br>${lineBreaks(sigText)}</p>` : "");
  return { text, html: `<div>${ownHtml ?? paragraphs(own)}${sig ? `<div class="signature">${sig}</div>` : ""}${quoted ? quotedHtml(quoted) : ""}</div>` };
}
