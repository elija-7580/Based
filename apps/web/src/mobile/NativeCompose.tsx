// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail schreiben in der iPhone-App: Neu, Antwort und Weiterleitung sind ein Blatt (ComposeSheet.swift). Geprüft und
// gesendet wird mit `useComposer`, also genau wie im Browser. Das Blatt schreibt nur den eigenen Text, auch formatiert
// (mailText.ts); das Zitat steht darunter und geht unverändert mit. Ohne Formatierung bleibt die Mail reiner Text.
// Entwürfe mit Bildern oder fremdem HTML zeigt weiter das Web (MailScreen.tsx).
import { invalidAddresses, splitDraftText, SIGNATURE_CONTEXTS, hasSignature, type SignatureSlot } from "@based/brain/mail";
import { flushSync } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { attachmentProblem } from "../mail/attachments.js";
import { fileSize } from "../mail/body.js";
import { OBJECT_ICON, useObjectHits, type PickedObject } from "../components/ObjectPicker.js";
import { MAIL_MENTION_NOTE, mentionTypes } from "../components/useComposeMention.js";
import { TITLE, useComposer } from "../mail/Composer.js";
import type { DeliveryChoice } from "../mail/delivery.js";
import { begunAddress, changeRecipients, recipientChoices, suggestRecipients } from "../mail/RecipientField.js";
import { deliveryNote, DELIVERY_OPTIONS } from "../mail/ScheduledMail.js";
import { draftParts, richToText } from "../mail/richText.js";
import { chooseSender, draftHasText, senderChoice, type MailStore } from "../mail/store.js";
import { mentionAt } from "../phone/askCard.js";
import { insertMention } from "../shell/composeMention.js";
import { objectNoun } from "../shell/objectDirectory.js";
import type { StoreClient } from "../worker/client.js";
import { fileSymbol } from "./NativeMail.js";
import { draftLines, linkFrom, mailHtml, plainLines, plainText, styled, tidyLines } from "./mailText.js";
import { symbolLead, useNativePart } from "./nativeScreens.js";

type Line = "to" | "cc" | "bcc";
const LINES: readonly Line[] = ["to", "cc", "bcc"];
const NONE: readonly PickedObject[] = [];

// Jede Datei behält ihre Kennung: Mit dem Platz in der Liste träfe ein Tipp nach dem Entfernen einer anderen die falsche.
const fileIDs = new WeakMap<File, string>();
let fileCount = 0;
const fileID = (f: File) => { let id = fileIDs.get(f); if (!id) fileIDs.set(f, id = "file-" + ++fileCount); return id; };

const refused = (text: string) => { const bad = invalidAddresses(text); return bad.length ? "Not an email address: " + bad.join(", ") : undefined; };

const ownText = (text: string, quoted: string) => (!quoted ? text : text.endsWith("\n\n" + quoted) ? text.slice(0, -quoted.length - 2) : splitDraftText(text).text);

/** Sucht zu „@“. Ein eigenes Teil, weil es die Suche nur mit Workspace gibt. */
function Mentions({ client, words, found }: { client: StoreClient; words: string; found: (hits: readonly PickedObject[]) => void }) {
  const { hits } = useObjectHits(client, words, mentionTypes, [], 6);
  useEffect(() => { found(hits); }, [hits, found]);
  useEffect(() => () => found(NONE), [found]);
  return null;
}

export function NativeCompose({ draftKey, store, client }: { draftKey: string; store: MailStore; client: StoreClient | undefined }) {
  const form = useComposer(draftKey, store, client);
  const [wrong, setWrong] = useState<Partial<Record<Line, string>>>({});
  // Je Zeile der Text, der noch keine Marke ist. Das Blatt meldet jeden Buchstaben, deshalb steht hier alles, was vor „Send“ getippt wurde.
  const [open, setOpen] = useState<Partial<Record<Line, string>>>({});
  // Dateien, die das Blatt noch liest, und ob danach gesichert wird.
  const [reading, setReading] = useState(0), [saves, setSaves] = useState(false);
  const live = useRef(form);
  live.current = form;
  const d = form?.d, files = d?.files ?? [];
  // Die 15 MiB gelten für alles, was hinausgeht: auch für die gewählten Anhänge der weitergeleiteten Mail.
  // Gezählt in derselben Einheit wie die Grenze, sonst stünde bei genau 15 MiB „16 MB“ da.
  const kept = d?.original?.files.filter((f) => d.included?.includes(f.id)) ?? [];
  // Was das Blatt gerade zeigt. Weicht der Entwurf davon ab, hat ihn jemand anderes geändert, dann übernimmt das Blatt ihn.
  const [held, setHeld] = useState(() => ({ html: d?.html, text: d?.text, quoted: d ? draftParts(d).quoted : "", rev: 0 }));
  if (d && (held.html !== d.html || held.text !== d.text)) setHeld({ html: d.html, text: d.text, quoted: draftParts(d).quoted, rev: held.rev + 1 });
  // Das Zitat steht fest, seit das Blatt offen ist: Wer selbst „On … wrote:“ tippt, hat damit nichts zitiert.
  const { quoted } = held, own = d && ownText(d.text, quoted);
  // `restoredHTML` zählt nur, solange niemand geschrieben hat.
  const lines = useMemo(() => (!d ? [] : d.html === undefined && !d.restoredHTML ? plainLines(own ?? "") : draftLines(d) ?? []), [d?.html, d?.restoredHTML, own]);
  const [before, setBefore] = useState(""), [hits, setHits] = useState(NONE);
  // Wie im Browser gibt es „@“ nur im Text ohne Formatierung.
  const at = client && d && d.html === undefined ? mentionAt(before, before.length) : undefined;
  const problems = { ...form?.problems, ...wrong };
  // Zwei Aufgaben können gleich heißen, deshalb steht die Herkunft im Namen: So nennen sie Auswahl, Bestätigung und VoiceOver.
  const after = form?.choices.length ? { value: form.selected?.taskID ?? "none", choices: [{ id: "none", label: "Leave tasks open" }, ...form.choices.map((t) => ({ id: t.taskID, label: `Complete ${t.title} · ${t.source}` }))],
    ...(form.selected ? { note: form.choice.mode === "now" ? "Updates last contact after sending." : "Choose Send now to complete the task." } : {}) } : undefined;
  const error = form?.deliveryError || (form?.s.sendError ? form.s.sendError + " Your message is still here." : undefined);
  const begun = LINES.some((line) => begunAddress(open[line] ?? ""));
  /** Macht aus Angefangenem Marken. Ist eines keine Adresse, bleibt alles stehen, und zurück kommt seine Zeile. */
  const settle = (): Line | undefined => {
    const now = store.getState().drafts[draftKey], texts = LINES.map((line) => ({ line, text: begunAddress(open[line] ?? "") })).filter(({ text }) => text);
    if (!now || !texts.length) return undefined;
    const bad = texts.flatMap(({ line, text }) => { const say = refused(text); return say ? [[line, say] as const] : []; });
    flushSync(() => {
      setWrong(Object.fromEntries(bad));
      if (bad.length) return;
      setOpen({});
      form?.set(Object.fromEntries(texts.map(({ line, text }) => [line, changeRecipients(now[line], text, true)])));
    });
    return bad[0]?.[0];
  };
  const save = () => { const line = settle(); if (line) return { wrong: line }; live.current?.save(); return true; };
  const sender = form && d ? senderChoice(d, form.s.accounts) : undefined;
  useNativePart("compose", form && d && own !== undefined ? {
    // Mit `uid`: zwei Antworten derselben Unterhaltung sind zwei Blätter, sonst stünde der Text der einen über den Empfängern der anderen.
    id: [draftKey, d.mode, ...(d.uid ? [d.uid] : [])].join(":"), title: TITLE[d.mode], focus: d.mode === "new" || d.mode === "forward" ? "to" : "text",
    ...(sender?.shown ? { from: { value: sender.value, choices: sender.options.map(({ id, label }) => ({ id, label })) } } : {}),
    to: recipientChoices(d.to), cc: recipientChoices(d.cc), bcc: recipientChoices(d.bcc), copies: d.showCc, subject: d.subject, text: own, body: { lines, rev: held.rev }, ...(quoted ? { quoted } : {}),
    ...(at !== undefined && hits.length ? { suggest: { note: MAIL_MENTION_NOTE, rows: hits.map((h) => ({ id: `${h.type}:${h.id}`, title: h.title, detail: h.type === "run" ? "Agent run" : objectNoun(h.type), lead: symbolLead(OBJECT_ICON[h.type] ?? "link") })) } } : {}),
    files: files.map((f) => ({ id: fileID(f), name: f.name, size: fileSize(f.size), symbol: fileSymbol(f.name, f.type) })), ...(files.length + kept.length ? { weight: Math.ceil([...files, ...kept].reduce((n, f) => n + f.size, 0) / (1 << 20) * 10) / 10 + " of 15 MiB" } : {}),
    ...(d.original ? { originals: { title: d.savedAs ? "Attachments saved with this draft" : "Original attachments", choices: d.original.files.map((f) => ({ id: f.id, label: f.filename, detail: fileSize(f.size), on: !!d.included?.includes(f.id) })) } } : {}),
    ...(hasSignature(form.signature) ? { signature: { on: form.signing, text: form.signature?.text ?? "" } } : {}),
    ...(form.options.some(({ id }) => id !== "signature") ? { signatures: { value: form.slot, choices: SIGNATURE_CONTEXTS.filter(({ id }) => id === "signature" || hasSignature(form.account?.[id])).map((o) => ({ id: o.id, label: o.id === "signature" && !form.account?.signature ? "No default" : o.label })) } } : {}),
    ...(form.deliverable ? { delivery: { value: form.choice.mode, choices: DELIVERY_OPTIONS.map(({ id, label, description }) => ({ id, label, ...(description ? { detail: description } : {}) })), ...(form.later ? { day: form.choice.day, time: form.choice.time, note: deliveryNote(form.choice) } : {}) } } : {}),
    ...(after ? { after } : {}), problems, ...(error ? { error } : {}), ...(form.s.sending ? { busy: true as const } : {}), ...(draftHasText(d) || begun || reading ? { dirty: true as const } : {}), ...(saves ? { saves: true as const } : {}), send: form.later ? "Schedule" : "Send",
  } : undefined, {
    // Sofort übernommen: „Send“ kommt gleich danach und muss den Buchstaben davor schon kennen.
    set: (name: string, value: string, on?: boolean | string) => flushSync(() => {
      if (!form || !d) return;
      form.setDeliveryError("");
      if (name === "text") form.set({ text: quoted ? value + "\n\n" + quoted : value });
      // Am Text, der keine Adresse war, wird weitergeschrieben: Der Hinweis dazu gilt nicht mehr.
      else if (name === "typed") { setWrong(({ [value as Line]: _, ...rest }) => rest); setOpen((now) => ({ ...now, [value]: typeof on === "string" ? on : "" })); }
      else if (name === "subject") form.set({ subject: value });
      else if (name === "from") form.set(chooseSender(d, value));
      else if (name === "copies") form.set({ showCc: true });
      else if (name === "original") form.set({ included: on ? [...(d.included ?? []), value] : (d.included ?? []).filter((x) => x !== value) });
      else if (name === "signature") form.set({ signature: !!on });
      else if (name === "slot") form.set({ signatureSlot: value as SignatureSlot, signature: true });
      else if (name === "delivery") form.set({ delivery: { ...form.choice, mode: value as DeliveryChoice["mode"] } });
      else if (name === "at") { const [day, time] = value.split(" "); form.set({ delivery: { mode: "later", day: day!, time: time! } }); }
      else if (name === "after") form.select(form.choices.find((t) => t.taskID === value));
    }),
    /** Zurück kommt die Fassung, in die der Text eingegangen ist. `null`: Er ist nicht übernommen, das Blatt behält und schickt ihn wieder. */
    body: (given: unknown) => flushSync(() => {
      if (!form || !d) return null;
      form.setDeliveryError("");
      const next = tidyLines(given), html = styled(next) ? mailHtml(next) : undefined, words = html === undefined ? plainText(next) : richToText(html), text = quoted ? words + "\n\n" + quoted : words;
      form.set({ html, text, quoted: html === undefined ? undefined : quoted });
      // Während die Mail hinausgeht, nimmt der Speicher nichts an.
      const now = store.getState().drafts[draftKey];
      if (!now || now.html !== html || now.text !== text) return null;
      setHeld((was) => ({ ...was, html, text }));
      return held.rev;
    }),
    link: (typed: string) => linkFrom(typed) ?? null,
    at: (typed: string) => { setBefore(typed); },
    /** Was statt der letzten `gone` Zeichen im Text steht. `typed`: die Zeile bis zur Einfügemarke beim Tipp, denn `before` hinkt ihr nach. */
    mention: (id: string, typed = before) => {
      const hit = hits.find((h) => `${h.type}:${h.id}` === id), from = client && d && d.html === undefined ? mentionAt(typed, typed.length) : undefined;
      return hit && from !== undefined ? { gone: typed.length - from, text: insertMention(typed, [from, typed.length], hit).text.slice(from) } : null;
    },
    /** Eine Marke dazu oder weg. `false`: Das ist keine Adresse, der Text bleibt im Feld stehen. */
    person: (line: Line, text: string, on: boolean) => {
      const say = on ? refused(text) : undefined;
      flushSync(() => {
        setWrong(({ [line]: _, ...rest }) => (say ? { ...rest, [line]: say } : rest));
        if (on) setOpen((now) => ({ ...now, [line]: say ? text : "" }));
        if (d && !say) form?.set({ [line]: changeRecipients(d[line], text, on) });
      });
      return !say;
    },
    find: (words: string) => (form ? suggestRecipients(words, form.known, client) : []),
    /** So viele Dateien liest das Blatt noch (negativ: so viele kommen doch nicht). Bis dahin geht nichts zu und nichts hinaus. */
    expect: (count: number) => flushSync(() => setReading((now) => Math.max(0, now + count))),
    /** Eine gelesene Datei, ohne `data` eine zu große oder (`type` „unread“) eine, die sich nicht lesen ließ. Zurück kommt `true` oder der Grund, warum sie fehlt. */
    attach: (name: string, type: string, data: string | null) => {
      let said: string | true = true;
      if (data === null) said = type === "unread" ? "It could not be read. Open it once in its own app, then try again." : "One mail takes up to 15 MiB.";
      else {
        const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type }), next = [...store.getState().drafts[draftKey]?.files ?? [], file];
        said = attachmentProblem([...next, ...kept.map((f) => ({ name: f.filename, size: f.size }))]) ?? true;
        if (said === true) flushSync(() => form?.set({ files: next }));
        if (said === true && !store.getState().drafts[draftKey]?.files?.includes(file)) said = "Try again.";
      }
      const last = reading <= 1;
      flushSync(() => { setReading((now) => Math.max(0, now - 1)); if (last || said !== true) setSaves(false); });
      // „Save draft“ hat auf die Dateien gewartet. Fehlt eine, bleibt das Blatt offen und sagt es.
      if (saves && last && said === true) save();
      return said;
    },
    detach: (id: string) => form?.set({ files: (store.getState().drafts[draftKey]?.files ?? []).filter((f) => fileID(f) !== id) }),
    /** `{ wrong }`: In dieser Zeile steht Angefangenes, das keine Adresse ist. Dann geschieht nichts. */
    send: () => { if (reading) return null; const line = settle(); if (line) return { wrong: line }; live.current?.send(); return true; },
    save: () => { if (!reading) return save(); const line = settle(); if (line) return { wrong: line }; flushSync(() => setSaves(true)); return true; },
    /** „Keep writing“: Was auf die Dateien wartete, gilt nicht mehr. */
    stay: () => flushSync(() => setSaves(false)),
    /** Schließt, wenn dabei nichts verloren geht. `false`: Es steht etwas darin, das Blatt fragt erst. Was es selbst weiß, ist dafür zu alt: Der letzte Buchstabe kommt mit demselben Tipp. */
    leave: () => { if (begun || reading || draftHasText(store.getState().drafts[draftKey])) return false; store.closeComposer(true); return true; },
    /** Verwerfen, oder schließen und den Text auf diesem Gerät behalten. */
    close: (discard: boolean) => store.closeComposer(discard),
  });
  return client && at !== undefined ? <Mentions client={client} words={before.slice(at + 1)} found={setHits} /> : null;
}
