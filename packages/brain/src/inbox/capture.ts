// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { blockCommands, captureTextParts, captureVoiceTitleFor, createMeeting, createPage, derivedID, isGeneratedVoiceTitle, voiceNotePlace, type WorkspaceStore } from "@based/core";
import { fromMs, putRecord } from "../agents/records.js";
import { NOTIFICATION_TYPE, type NotificationData } from "./notifications.js";

export interface QuickCapture {
  id: string;
  source: "watch" | "share" | "inbox" | "mcp";
  at: number;
  text?: string;
  duration?: number;
  asset?: { id: string; name: string; mime?: string; size: number };
}

/** A local hint only. The original remains attached, no document is uploaded for classification. */
export function captureKind(input: Pick<QuickCapture, "text" | "asset">): string {
  const name = (input.asset?.name ?? "") + " " + (input.text?.slice(0, 300) ?? "");
  if (/rechnung|invoice|quittung|receipt|kassabon/i.test(name)) return "Invoice or receipt";
  if (/vertrag|contract|agreement/i.test(name)) return "Contract";
  if (/^audio\//.test(input.asset?.mime ?? "")) return "Voice note";
  if (/screenshot|bildschirmfoto|screen shot/i.test(name)) return "Screenshot";
  if (/^image\//.test(input.asset?.mime ?? "")) return "Photo";
  if (input.asset) return "Document";
  if (/^https?:\/\//i.test(input.text?.trim() ?? "")) return "Link";
  return "Note";
}

/** All records have one commit. Replaying the same native transfer after a crash returns the existing page. */
export function saveQuickCapture(store: WorkspaceStore, item: QuickCapture) {
  if (store.isReadOnly || !item.id || item.id.length > 160 || !Number.isFinite(item.at)) throw new Error("Can’t save this capture.");
  const page = derivedID("capture-page-v1", item.source, item.id);
  const notification = derivedID("capture-inbox-v1", item.source, item.id);
  if (store.blocks.has(page)) return page;
  if (store.persistence?.tombstone(`block:${page}`) || store.persistence?.tombstone(`block:${notification}`)) {
    throw new Error("This capture was deleted.");
  }
  const text = item.text?.trim();
  const asset = item.asset;
  if (!asset && !text) throw new Error("Add a note or file.");
  const kind = captureKind(item);
  const source = item.source === "watch" ? "Apple Watch" : item.source === "share" ? "Share" : item.source === "mcp" ? "MCP" : "Inbox";
  const audio = asset?.mime?.startsWith("audio/") === true;
  // Der Dateiname der eigenen Aufnahme ist kein Titel; nach der Spracherkennung heißt sie nach ihrem Inhalt.
  const title = (text ? captureTextParts(text).title : audio && isGeneratedVoiceTitle(asset.name) ? captureVoiceTitleFor(new Date(item.at)) : asset?.name || kind).slice(0, 180);
  const at = fromMs(item.at);
  const data: NotificationData = {
    v: 1, kind: "capture", captureID: item.id, state: "unseen", at, key: "page:" + page, title, actor: { kind: "system", name: source },
    ...(text || !asset || asset.mime?.startsWith("audio/") ? { captureIdea: { status: "waiting" as const, reason: "Original saved. Awaiting idea filing or owner confirmation." } } : {}),
    body: kind + " · " + source, target: { type: "page", id: page },
    ...(asset ? { captureFile: { id: asset.id, name: asset.name, size: asset.size, ...(asset.mime ? { mime: asset.mime } : {}) } } : {}),
  };
  const voice = audio && !!item.duration && item.duration > 0 && Number.isFinite(item.duration);
  store.atomic("Save to Inbox", () => {
    // Sprachnotizen sammeln sich in „Voice notes“ statt je als eigene Seite oben in der Seitenleiste.
    createPage(store, { title, id: page, ...(voice ? voiceNotePlace(store) : {}) });
    if (text) blockCommands.insertBlock(store, { inside: page }, "text", { text });
    if (asset) {
      const ref = { id: asset.id, name: asset.name, size: asset.size, ...(asset.mime ? { mime: asset.mime } : {}) };
      if (voice) {
        createMeeting(store, { parent: "b:" + page, title, info: { status: "done", voiceNote: true, startedAt: at, endedAt: at + item.duration!, duration: item.duration!,
          tracks: [{ role: "upload", asset: ref, offset: 0, duration: item.duration! }] } });
      } else {
        const type = asset.mime?.startsWith("image/") && asset.mime !== "image/svg+xml" ? "image" : "file";
        if (!blockCommands.insertBlock(store, { inside: page }, type, { props: { asset: ref } })) throw new Error("Attachment could not be saved.");
      }
    }
    store.transact("Inbox receipt", (tx) => putRecord(store, tx, NOTIFICATION_TYPE, notification, "", data));
  });
  if (!store.blocks.has(page) || !store.blocks.has(notification)) throw new Error("Could not save the capture.");
  return page;
}
