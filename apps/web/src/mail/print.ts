// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: eine Unterhaltung drucken oder als PDF sichern (P). Gedruckt wird ein eigenes Blatt: Betreff, dann je Nachricht
// Absender, Empfänger, Datum und Inhalt. Der Rahmen führt keine Skripte aus und lädt Bilder aus dem Netz nur, wenn sie für
// alle Nachrichten der Unterhaltung erlaubt sind: die Regel gilt fürs ganze Blatt.
import { formatAddress, type MailMessage } from "@based/brain/mail";
import { printSheet } from "../mobile/printSheet.js";
import { printHTML } from "../shell/print.js";
import { fileSize, fullTime, prefersHtml, withoutRemoteImages, escapeHTML as esc } from "./body.js";
import type { MailStore } from "./store.js";

export function printDocument(subject: string, messages: readonly MailMessage[], images: boolean): string {
  const csp = `default-src 'none'; img-src data:${images ? " https:" : ""}; style-src 'unsafe-inline'`;
  // Stile am Element: eine Mail mit eigenem <style> verändert so die Köpfe der anderen nicht.
  const line = (label: string, value: string) => (value ? `<div style="font-size:0.75rem;line-height:1.5"><b>${label}</b> ${esc(value)}</div>` : "");
  const part = (m: MailMessage) => {
    const files = m.attachments.filter((a) => !a.inline).map((a) => `${a.filename || "attachment"} (${fileSize(a.size)})`).join(", ");
    const body = m.html && prefersHtml(m) ? (images ? m.html : withoutRemoteImages(m.html)) : `<div style="white-space:pre-wrap">${esc(m.text)}</div>`;
    return `<section style="border-top:1px solid;margin-top:1.25rem;padding-top:0.75rem"><header style="margin-bottom:1rem">${line("From", formatAddress(m.from))}${line("To", m.to.map(formatAddress).join(", "))}${line("Cc", m.cc.map(formatAddress).join(", "))}${line("Date", fullTime(m.date))}${line("Attachments", files)}</header>${body}</section>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${esc(csp)}"><title>${esc(subject)}</title>`
    + "<style>html{color-scheme:light}body{margin:0;background:Canvas;color:CanvasText;font:0.875rem/1.5 system-ui,sans-serif;overflow-wrap:anywhere}img,table{max-width:100%}img{height:auto}pre{white-space:pre-wrap}blockquote{margin:0.5rem 0;padding-left:0.75rem;border-left:1px solid}</style>"
    + `</head><body><h1 style="margin:0;font-size:1.25rem;line-height:1.3">${esc(subject)}</h1>${messages.map(part).join("")}</body></html>`;
}

/** Die offene Unterhaltung drucken. */
export async function printConversation(store: MailStore): Promise<void> {
  const { open, images } = store.getState();
  if (!open) return;
  const allowed = open.messages.every((m) => !m.remoteImages || images.has(m.id) || !!store.sender(m.from.address)?.images);
  const subject = open.subject || "(no subject)";
  try {
    const sheet = printSheet();
    if (sheet) await sheet(printDocument(subject, open.messages, allowed), subject); else await printHTML(printDocument(subject, open.messages, allowed), subject, document, "allow-same-origin allow-modals");
  } catch (e) { store.notify(e instanceof Error ? e.message : String(e), "error"); }
}
