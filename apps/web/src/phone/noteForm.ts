// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die schnelle Notiz als Blatt von iOS (mobile/nativeForm.ts, gezeichnet in FormSheet.swift): dieselben Schritte und Texte
// wie im gezeichneten Blatt daneben (PhoneCapture.tsx).
import { formatBytes, isGeneratedVoiceTitle } from "@based/core";
import type { NotificationData } from "@based/brain/inbox";
import type { NativeForm } from "../mobile/nativeForm.js";
import { filing } from "./filing.js";
import { checkLine, hasText, isPdf, type ScanCheck } from "./scanCheck.js";
import type { Handover } from "./scanHandover.js";

type Items = NativeForm["sections"][number]["items"];
export interface NoteView {
  /** Kennung dieses Öffnens. Sie steht in der Kennung des Blatts: Was die Hülle für ein früheres noch schickt, gehört nicht in dieses. */ session?: string;
  /** Warum gerade nichts hinausgeht, etwa weil noch diktiert wird. */ notice?: string | undefined;
  panel: "text" | "saving" | "discard" | "retry" | "error" | "saved" | "queue" | "handover";
  text: string; file: File | undefined; /** Die Datei dieser Notiz wird noch vom Gerät geholt; bis dahin lässt sie sich nicht sichern. */ fetching?: boolean; /** Text oder Datei passen nicht mehr auf das Gerät und enden mit der App. */ unkept?: boolean; /** Gerade läuft schon eine Aufnahme. */ busyVoice: boolean;
  /** Gespeichert wird eine Aufnahme, keine getippte Notiz. */ voice: boolean;
  persistent: boolean; temporary: boolean; error: string; /** Zur Notiz gehören eine Datei und Text: zwei Kopien. */ both?: boolean; queueTitle: string; truncated: boolean;
  /** Die eben gespeicherte Notiz, sobald sie in der Inbox steht. */ saved: NotificationData | undefined; /** Was sich im Blatt „gespeichert“ anhören lässt. */ sound: boolean;
  /** Zur Notiz gehört ein Foto. */ photo?: boolean; /** Was im PDF dieser Notiz als Text steht. */ check?: ScanCheck | undefined; /** Der Name im Feld, solange die Hand darin ist. */ typedName?: string | undefined; /** Der Name kommt aus dem Text des Scans. */ suggested?: boolean;
  /** Der Main Agent ist da, und es lässt sich ihm schreiben. */ gives?: boolean; /** Ist schon bei ihm. */ given?: boolean; handover?: Handover | undefined;
  queue: readonly { id: string; data: NotificationData }[];
  playing: { id: string; playing: boolean; failed?: true } | undefined;
}

/** Kennung der Wiedergabe im Blatt „gespeichert“. */
export const SAVED = "saved";
/** Kennung, unter der ein Scan ankommt: Nur er bekommt einen Namen aus seinem Text. */
export const SCAN = "scan";
/** So viel vom Text steht im Blatt. Den Rest nennt es. */
const SHOWN = 4_000;
const quiet = (id: string, label: string) => ({ kind: "words" as const, id, label, tone: "quiet" as const });

/** Ein PDF: Name zum Ändern, was als Text darin steht, und der Weg zum Main Agent. */
function pdfItems(v: NoteView, file: File): Items {
  return [
    { kind: "text", id: "name", label: "File name", named: true, value: v.typedName ?? file.name.replace(/\.pdf$/i, ""), detail: (v.suggested ? "Suggested from the text · " : "") + formatBytes(file.size) },
    ...(v.check ? [{ kind: "words" as const, id: "check", ...checkLine(v.check) }] : []),
    ...givenItem(v), ...giveItem(v),
    REMOVE,
  ];
}
const REMOVE = { kind: "button" as const, id: "remove", label: "Remove file", symbol: "trash" };
/** Öffnet den gemeinsamen Entwurf aus Datei und Text. Er wartet wie „Save“ auf ein laufendes Diktat. */
const giveItem = (v: NoteView): Items => v.gives && !v.given && (v.photo || hasText(v.check))
  ? [{ kind: "button", id: "give", label: "Give to main agent…", symbol: "paperplane", waits: true }] : [];
const givenItem = (v: NoteView): Items => v.given ? [{ kind: "words", id: "given", label: "Sent to the main agent" }] : [];

/** Wohin es geht, und bei einem neuen Ziel die Zusage dafür. */
function destination(h: Handover): NativeForm["sections"][number] {
  return { id: "to", title: "Where it goes", items: [
    { kind: "info", id: "agent", label: "Main agent", ...(h.place ? { value: h.place } : {}), symbol: "person" },
    { kind: "info", id: "model", label: "Model", value: h.model ?? "Agent default", symbol: "cpu" },
    ...(h.account ? [{ kind: "info" as const, id: "account", label: "Account", value: h.account, symbol: "person.crop.circle" }] : []),
    ...(h.confirm ? [{ kind: "button" as const, id: "confirm:" + h.confirm, label: "Use this destination", symbol: "checkmark", waits: true as const }] : []),
  ] };
}

/** Datei und Nachricht als ein Entwurf: was beim Main Agent ankommt, bevor es gesendet wird. */
function handoverForm(h: Handover, v: NoteView): NativeForm {
  const { text } = h, rest = (text?.length ?? 0) - SHOWN, error = h.error ?? v.notice;
  return {
    id: "quick-note-handover", title: "Give to main agent", close: "Cancel", save: { label: "Send", ...(h.ready ? {} : { disabled: true as const }) },
    ...(h.edited ? { dirty: true as const } : {}), ...(h.sending ? { busy: true as const } : {}), ...(error ? { error } : {}),
    sections: [
      { id: "message", items: [{ kind: "text", id: "message", label: "Message", placeholder: h.photo ? "Describe the attached images." : "Summarize the attached text.", value: h.message, long: true, ...(v.busyVoice ? {} : { dictate: true as const }) }] },
      { id: "gets", title: "What the main agent gets", note: h.photo ? "A copy of the photo is sent with your message, without its location or other hidden details. The original stays in your note." : "Only the text is sent, not the pages themselves. The PDF stays in your note.", items: [
        { kind: "info", id: "document", label: h.name, value: formatBytes(h.size), symbol: h.photo ? "photo" : "doc.text" },
        ...(h.smaller ? [quiet("smaller", "A smaller copy is sent.")] : []),
        ...(h.note ? [{ kind: "words" as const, id: "missing", label: h.note, tone: "danger" as const }] : []),
        ...(h.reading ? [quiet("reading", h.photo ? "Preparing the photo…" : "Reading the text…")] : []),
        ...(text ? [{ kind: "words" as const, id: "text", label: rest > 0 ? text.slice(0, SHOWN) + "…" : text }] : []),
        ...(rest > 0 ? [quiet("rest", rest.toLocaleString("en-US") + " more characters are sent as well.")] : []),
      ] },
      destination(h),
    ],
  };
}

/** Jedes Öffnen ist ein eigenes Blatt. Beim Tippen bleibt die Kennung gleich. */
export function noteForm(v: NoteView): NativeForm {
  const form = panelForm(v);
  return v.session ? { ...form, id: form.id + ":" + v.session } : form;
}

function panelForm(v: NoteView): NativeForm {
  const player = (id: string): Items => {
    const mine = v.playing?.id === id ? v.playing : undefined;
    return [{ kind: "button", id: "play:" + id, label: mine?.playing ? "Pause" : "Play", symbol: mine?.playing ? "pause.fill" : "play.fill" },
      ...(mine?.failed ? [{ kind: "words" as const, id: "failed:" + id, label: "Can’t play this file here. Try again when it’s available.", tone: "danger" as const }] : [])];
  };
  const receipt = (id: string, data: NotificationData): Items => {
    const { page, label } = filing(data);
    return [page ? { kind: "button", id: "page:" + page, label, symbol: "arrow.up.forward" } : quiet("filing:" + id, label)];
  };
  const audio = (data: NotificationData) => !!data.captureFile?.mime?.startsWith("audio/");
  const alarm: NativeForm["sections"] = v.temporary ? [{ id: "temporary", items: [{ kind: "words", id: "temporary", label: "Temporary storage. Notes may disappear on reload.", tone: "danger" }] }] : [];
  if (v.panel === "text" || (v.panel === "saving" && !v.voice)) {
    return {
      id: "quick-note", title: v.persistent ? "Quick note" : "Temporary note", close: "Close", save: { label: "Save", ...((v.text.trim() || v.file) && !v.fetching ? {} : { disabled: true as const }) }, ...(v.panel === "saving" ? { busy: true as const } : {}), ...(v.notice ? { error: v.notice } : {}),
      sections: [
        { id: "note", items: [{ kind: "text", id: "text", label: "Note", placeholder: "Write a note…", value: v.text, long: true, focus: true, ...(v.busyVoice ? {} : { dictate: true as const }) }] },
        ...(v.unkept ? [{ id: "unkept", items: [{ kind: "words" as const, id: "unkept", label: "This draft couldn’t be stored on this device. Save it before you close the app.", tone: "danger" as const }] }] : alarm),
        { id: "more", items: [
          ...(v.file && isPdf(v.file) ? pdfItems(v, v.file) : v.file ? [{ kind: "info" as const, id: "file", label: v.file.name, value: formatBytes(v.file.size), symbol: v.photo ? "photo" : "paperclip" }, ...givenItem(v), ...giveItem(v), REMOVE]
            : [{ kind: "attach" as const, id: "attach", label: "Add a photo or file", symbol: "paperclip", scan: SCAN }]),
          { kind: "button", id: "record", label: "Record a voice note", symbol: "mic", ...(v.busyVoice ? { disabled: true as const } : {}) },
        ] },
      ],
    };
  }
  if (v.panel === "handover" && v.handover) return handoverForm(v.handover, v);
  const base = { title: "Inbox", half: true as const };
  switch (v.panel) {
    case "saving": return { ...base, id: "quick-note-saving", close: "Close", busy: true, sections: [...alarm, { id: "saving", items: [quiet("saving", "Saving…")] }] };
    case "retry": return { ...base, title: "Not saved yet", id: "quick-note-retry", close: "Close", error: v.error, sections: [...alarm, ...(v.given ? [{ id: "given", items: givenItem(v) }] : []),
      { id: "retry", items: [{ kind: "button", id: "retry", label: "Retry", role: "primary", symbol: "arrow.clockwise" }] },
      { id: "more", items: [{ kind: "button", id: "copy", label: v.both ? "Download the file" : "Download a copy", symbol: "square.and.arrow.up" }, ...(v.both ? [{ kind: "button" as const, id: "copy-text", label: "Download the text", symbol: "doc.text" }] : []), { kind: "button", id: "discard", label: "Discard…", symbol: "trash", role: "danger" }] }] };
    case "discard": return { ...base, title: "Discard note", id: "quick-note-discard", close: "Close", sections: [...alarm, { id: "what", items: [{ kind: "words", id: "what", label: "This removes the unsaved draft from this screen." }] },
      { id: "choose", items: [{ kind: "button", id: "keep", label: "Keep", symbol: "arrow.uturn.backward" }, { kind: "button", id: "discard:yes", label: "Discard", symbol: "trash", role: "danger" }] }] };
    case "error": return { ...base, title: "No recording", id: "quick-note-error", close: "Done", error: v.error, sections: alarm };
    case "saved": return { ...base, id: "quick-note-saved", close: "Done", sections: [...alarm, { id: "saved", items: [
      { kind: "words", id: "saved", label: v.temporary ? "Saved until Based reloads" : "Saved on this device" },
      ...givenItem(v),
      ...(v.saved && v.sound && !isGeneratedVoiceTitle(v.saved.title) ? [{ kind: "words" as const, id: "heard", label: v.saved.title }] : []),
      ...(v.saved ? receipt(SAVED, v.saved) : [quiet("filing", "Waiting for filing · Outside the recent Inbox preview")]),
      ...(v.sound || (v.saved && audio(v.saved)) ? player(SAVED) : []),
      ...giveItem(v),
    ] }] };
    default: return { id: "quick-note-queue", title: v.queueTitle, close: "Done", sections: [...alarm, ...(v.truncated ? [{ id: "latest", items: [], note: "Only the latest Inbox entries are shown." }] : []),
      ...v.queue.map(({ id, data }): NativeForm["sections"][number] => ({ id, items: [
        { kind: "button", id: "open:" + id, label: data.title, symbol: audio(data) ? "waveform" : "doc.text", ...(data.target?.type === "page" ? {} : { disabled: true as const }) },
        ...(audio(data) ? player(id) : []), ...receipt(id, data),
        ...(data.captureFiling && (data.captureIdea || audio(data)) ? [quiet("copy:" + id, copied(data.captureFiling))] : []),
      ] }))] };
  }
}

/** Was aus der Datei im Ablageordner wurde. */
export function copied(f: NonNullable<NotificationData["captureFiling"]>): string {
  return f.status === "failed" ? "Copy failed · " + (f.reason ?? f.filename) : f.status === "copied" ? "File copied to " + f.folder + "/" + f.filename : "Waiting for file sync";
}
