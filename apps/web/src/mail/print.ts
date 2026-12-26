// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: eine Unterhaltung drucken oder als PDF sichern (P). Gedruckt wird ein eigenes Blatt: Betreff, dann je Nachricht
// Absender, Empfänger, Datum und Inhalt. Der Rahmen führt keine Skripte aus. Bilder kommen wie beim Lesen über den
// Server; nur mit einem älteren Server lädt das Blatt sie selbst, und nur, wenn sie für alle Nachrichten erlaubt sind.
import { formatAddress, type MailMessage } from "@based/brain/mail";
import { printSheet } from "../mobile/printSheet.js";
import { printHTML } from "../shell/print.js";
import { fileSize, fullTime, prefersHtml, withInlineImages, withoutRemoteImages, escapeHTML as esc } from "./body.js";
import type { MailStore } from "./store.js";

export function printDocument(subject: string, messages: readonly MailMessage[], images: boolean, inline: ReadonlyMap<string, Readonly<Record<string, string>>> = new Map()): string {
  const csp = `default-src 'none'; img-src data:${images ? " https:" : ""}; style-src 'unsafe-inline'`;
  // Stile am Element: eine Mail mit eigenem <style> verändert so die Köpfe der anderen nicht.
  const line = (label: string, value: string) => (value ? `<div style="font-size:0.75rem;line-height:1.5"><b>${label}</b> ${esc(value)}</div>` : "");
  const part = (m: MailMessage) => {
    const files = m.attachments.filter((a) => !a.inline).map((a) => `${a.filename || "attachment"} (${fileSize(a.size)})`).join(", ");
    const body = m.html && prefersHtml(m) ? (images ? m.html : inline.has(m.id) ? withInlineImages(m.html, inline.get(m.id)!) : withoutRemoteImages(m.html)) : `<div style="white-space:pre-wrap">${esc(m.text)}</div>`;
    return `<section style="border-top:1px solid;margin-top:1.25rem;padding-top:0.75rem"><header style="margin-bottom:1rem">${line("From", formatAddress(m.from))}${line("To", m.to.map(formatAddress).join(", "))}${line("Cc", m.cc.map(formatAddress).join(", "))}${line("Date", fullTime(m.date))}${line("Attachments", files)}</header>${body}</section>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${esc(csp)}"><title>${esc(subject)}</title>`
    + "<style>html{color-scheme:light}body{margin:0;background:Canvas;color:CanvasText;font:0.875rem/1.5 system-ui,sans-serif;overflow-wrap:anywhere}img,table{max-width:100%}img{height:auto}pre{white-space:pre-wrap}blockquote{margin:0.5rem 0;padding-left:0.75rem;border-left:1px solid}</style>"
    + `</head><body><h1 style="margin:0;font-size:1.25rem;line-height:1.3">${esc(subject)}</h1>${messages.map(part).join("")}</body></html>`;
}

/** Die offene Unterhaltung drucken. */
export async function printConversation(store: MailStore): Promise<void> {
  const { open, images, imageMode } = store.getState();
  if (!open) return;
  const allows = (m: MailMessage) => images.has(m.id) || !!store.sender(m.from.address)?.images;
  if (store.canFetchImages()) await Promise.all(open.messages.map((m) => m.html && m.remoteImages && (imageMode === "auto" || allows(m)) ? store.fetchImages(m.id, m.html) : undefined));
  // Erst jetzt fragen: Beim Holen stellt sich heraus, ob der Server es überhaupt kann.
  const proxy = store.canFetchImages(), direct = !proxy && open.messages.every((m) => !m.remoteImages || allows(m));
  const inline = new Map([...store.getState().fetched].filter(([id]) => proxy && open.messages.some((m) => m.id === id && (imageMode === "auto" || allows(m)))));
  const subject = open.subject || "(no subject)";
  try {
    const html = printDocument(subject, open.messages, direct, inline), sheet = printSheet();
    if (sheet) await sheet(html, subject); else await printHTML(html, subject, document, "allow-same-origin allow-modals");
  } catch (e) { store.notify(e instanceof Error ? e.message : String(e), "error"); }
}
