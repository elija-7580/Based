// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useSyncExternalStore, type ClipboardEvent } from "react";
import { MAX_CHAT_IMAGES, MAX_CHAT_IMAGE_BYTES, validChatImages, type ChatImage } from "@based/brain";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";

const limit = "Paste up to four PNG or JPEG images, 6 MB total.";
type PictureState = { images: readonly ChatImage[]; busy: boolean; rejected?: boolean; error?: string; caption?: string };
const empty: PictureState = { images: [], busy: false };

function read(file: File): Promise<ChatImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => reject(new Error("Cannot read this image."));
    reader.onload = () => resolve({ mimeType: file.type as ChatImage["mimeType"], data: String(reader.result).split(",")[1] ?? "" });
    reader.readAsDataURL(file);
  });
}

/** Lives with the conversation in this window. No file names, disk writes or asset uploads. */
export class PictureDraft {
  private current = empty;
  private readonly listeners = new Set<() => void>();
  snapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(value: PictureState) {
    this.current = value;
    for (const listener of this.listeners) listener();
  }
  private recipient: string | undefined;
  matches(recipient: string | undefined) { return this.recipient === recipient; }
  async paste(event: ClipboardEvent<HTMLTextAreaElement>, recipient?: string) {
    const files = Array.from(event.clipboardData.files).filter(f => f.type.startsWith("image/"));
    if (!files.length) return;
    event.preventDefault();
    if (this.current.busy) return;
    const { images } = this.current;
    if (!images.length) this.recipient = recipient;
    if (!this.matches(recipient)) {
      this.update({ ...this.current, rejected: true, error: "Recipient changed. Remove the previous pictures before adding new ones." });
      return;
    }
    if (files.length + images.length > MAX_CHAT_IMAGES || files.reduce((n, f) => n + f.size, 0) > MAX_CHAT_IMAGE_BYTES ||
        files.some(f => !["image/png", "image/jpeg"].includes(f.type))) {
      this.update({ ...this.current, rejected: true, error: limit });
      return;
    }
    this.update({ ...this.current, busy: true });
    try {
      const next = [...images, ...await Promise.all(files.map(read))];
      if (validChatImages(next)) this.update({ images: next, busy: false });
      else this.update({ images, busy: false, rejected: true, error: limit });
    } catch {
      this.update({ images, busy: false, rejected: true, error: "Couldn’t read the picture. Copy it again." });
    }
  }
  dismissRejected() {
    if (!this.current.busy && this.current.rejected) this.update({ images: this.current.images, busy: false });
  }
  edited() {
    if (!this.current.busy && !this.current.rejected && this.current.caption !== undefined) this.update({ images: this.current.images, busy: false });
  }
  remove(index: number) {
    if (!this.current.busy) this.update({ images: this.current.images.filter((_, i) => i !== index), busy: false });
  }
  begin(caption: string) { this.update({ images: this.current.images, busy: true, caption }); }
  finish(sent: boolean, error?: string) {
    this.update(sent ? empty : { ...this.current, busy: false, ...(error ? { error } : {}) });
  }
}

const idle = new PictureDraft();
export function usePictures(draft = idle) {
  return useSyncExternalStore(draft.subscribe, draft.snapshot);
}

export function PictureStrip({ draft }: { draft: PictureDraft }) {
  const { images, busy, error, rejected } = usePictures(draft);
  return <>
    {images.length > 0 && <div role="group" aria-label="Attached images" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      {images.map((image, i) => <span key={i} style={{ display: "inline-flex", alignItems: "center" }}>
        <img width={52} height={52} style={{ objectFit: "contain" }} alt={"Image " + (i + 1)} src={"data:" + image.mimeType + ";base64," + image.data} />
        <BasedIconButton label={"Remove image " + (i + 1)} icon={<Icon name="close" size={16} />} disabled={busy} onClick={() => draft.remove(i)} />
      </span>)}
      <span className="t-desc">Sent with this message only</span>
    </div>}
    {error && <div role="alert" className="t-desc composer-error">{error}
      {rejected && <BasedButton variant="ghost" label={images.length ? "Keep current pictures" : "Continue without pictures"}
        disabled={busy} onClick={() => draft.dismissRejected()} />}
    </div>}
  </>;
}

const drafts = new WeakMap<object, PictureDraft>();
export function picturesFor(scope: object): PictureDraft {
  let draft = drafts.get(scope);
  if (!draft) drafts.set(scope, draft = new PictureDraft());
  return draft;
}
