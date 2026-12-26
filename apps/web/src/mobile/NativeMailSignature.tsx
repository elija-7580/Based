// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Signaturen eines Mail-Kontos in der iPhone-App: dieselben drei Plätze, Prüfungen und Texte wie im Browser
// (`useSignatureForm`), gezeichnet von FormSheet.swift. „Formatted“ ist hier dazugekommen, weil niemand am Telefon HTML
// tippt. Gespeichert wird auch dann HTML, wie es das Schreibfeld einer Mail erzeugt. Eine Signatur, die mehr enthält
// (Logo, Tabelle), steht wie im Browser als HTML da und bleibt, wie sie ist.
import { SIGNATURE_CONTEXTS, type MailAccount, type SignatureSlot } from "@based/brain/mail";
import { useEffect, useState, useSyncExternalStore } from "react";
import { richToText } from "../mail/richText.js";
import { signatureDocument, slotHint, useFrameStyle, useSignatureForm } from "../mail/Signature.js";
import type { MailStore } from "../mail/store.js";
import { mailHtml, mailLines, plainLines, plainText, type MailLine } from "./mailText.js";
import { useNativeForm, type NativeItem } from "./nativeForm.js";

type Way = "plain" | "rich" | "html";

export function NativeSignature({ store }: { store: MailStore }) {
  const s = useSyncExternalStore(store.subscribe, store.getState), account = s.accounts.find((a) => a.id === s.signatureDialog);
  return account ? <Form key={account.id} account={account} store={store} /> : null;
}

function Form({ account, store }: { account: MailAccount; store: MailStore }) {
  const close = () => store.showSignatureDialog(undefined);
  const f = useSignatureForm(account, store, close), { slot, kind, text, html } = f, frame = useFrameStyle();
  // Wer HTML vor sich hat, bleibt dabei, auch wenn es zwischendurch einfach genug für „Formatted“ wäre.
  const [code, setCode] = useState<Partial<Record<SignatureSlot, boolean>>>({});
  const lines = html.trim() ? mailLines(html) : plainLines(""), way: Way = kind === "plain" ? "plain" : code[slot] ?? !lines ? "html" : "rich";
  const [seen, setSeen] = useState({ html, rev: 0 });
  useEffect(() => { const timer = setTimeout(() => setSeen((now) => (now.html === html ? now : { html, rev: now.rev + 1 })), 400); return () => clearTimeout(timer); }, [html]);
  const wayTo = (next: Way) => {
    if (next === "plain") return f.edit({ kind: "plain", ...(!text.trim() && html.trim() ? { text: richToText(html) } : {}) });
    setCode((now) => ({ ...now, [slot]: next === "html" }));
    f.edit({ kind: "html", ...(!html.trim() && text.trim() ? { html: mailHtml(plainLines(text)) } : {}) });
  };
  const field: NativeItem = way === "plain" ? { kind: "text", id: "text:" + slot, label: "Signature", long: true, value: text, placeholder: "Your name\nCompany · example.com" }
    : way === "rich" ? { kind: "rich", id: "rich:" + slot, label: "Signature", lines: lines ?? [], rev: 0, placeholder: "Your name" }
      : { kind: "text", id: "html:" + slot, label: "HTML code", keys: "code", long: true, value: html };
  const note = f.empty && way === "rich" && slot === "signature" && !account.signature ? "No signature yet." : f.note;
  useNativeForm({
    id: "signature:" + account.id, title: "Signature", lead: { title: account.name, lines: [account.email] }, close: "Cancel", save: { label: "Save" },
    ...(f.busy ? { busy: true as const } : {}), ...(f.error ? { error: f.error } : {}), ...(f.changed ? { dirty: true as const } : {}),
    sections: [
      { id: "slot", note: slotHint(slot) + ".", items: [{ kind: "pick", id: "slot", label: "Use for", value: slot, choices: SIGNATURE_CONTEXTS.map(({ id, label }) => ({ id, label })) }] },
      { id: "way", items: [{ kind: "segments", id: "way", label: "Signature format", value: way, choices: [{ id: "plain", label: "Plain text" }, ...(lines ? [{ id: "rich", label: "Formatted" }] : []), { id: "html", label: "HTML" }] }] },
      { id: "body", ...(note ? { note } : way === "html" ? { note: "Recipients see this HTML. A plain-text version is created automatically." } : {}), items: [field] },
      ...(way === "html" && !f.empty ? [{ id: "preview", title: "Preview", items: [{ kind: "frame" as const, id: "preview:" + slot, label: "Signature preview", rev: seen.rev }] }] : []),
    ],
  }, {
    set: (id, value) => {
      if (id === "slot") f.setSlot(value as SignatureSlot);
      else if (id === "way") wayTo(value as Way);
      else if (id === "text:" + slot) f.edit({ text: String(value) });
      else if (id === "html:" + slot) { setCode((now) => ({ ...now, [slot]: true })); f.edit({ html: String(value) }); }
    },
    lines: (id, next: MailLine[]) => { if (id === "rich:" + slot) f.edit({ html: plainText(next).trim() ? mailHtml(next) : "" }); },
    document: () => signatureDocument(html, frame, true),
    save: f.save, close,
  });
  return null;
}
