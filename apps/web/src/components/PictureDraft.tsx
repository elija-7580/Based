// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useRef, useSyncExternalStore, type ClipboardEvent } from "react";
import { MAX_CHAT_IMAGES, MAX_CHAT_IMAGE_BYTES, validChatImages, type ChatImage } from "@based/brain";
import { BasedButton, BasedIconButton, BasedMenu, type BasedMenuItem } from "@based/ui/astryx";
import type { ModelChoice } from "../chat/aiConfig.js";
import { Icon } from "../icons.js";

// Only held in memory with the picture batch. The chat itself is scoped by picturesFor.
export function chatPictureRecipient(model: ModelChoice | undefined) {
  return model && JSON.stringify([model.ref, model.account, model.source, model.program?.source]);
}

const limit = "Add up to four PNG or JPEG images, 6 MB total.";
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

const unreadable = "Couldn’t read the picture. Try another PNG or JPEG.";
type PictureReads = { batches: (readonly File[])[]; error?: string; done?: Promise<void> };

// Clipboard items are readable only during the paste event. A browser can expose
// the same image in both lists, so use items only if files supplied no images.
function clipboardImages(data: DataTransfer) {
  const files = Array.from(data.files).filter(f => f.type.startsWith("image/"));
  if (files.length) return files;
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
    try {
      const file = item.getAsFile();
      if (!file) return null;
      files.push(file);
    } catch { return null; }
  }
  return files;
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
  private reading?: PictureReads;
  async paste(event: ClipboardEvent<HTMLTextAreaElement>, recipient?: string) {
    const files = clipboardImages(event.clipboardData);
    if (files?.length === 0) return;
    event.preventDefault();
    return this.addFiles(files, recipient);
  }
  async addFiles(files: readonly File[] | null, recipient?: string) {
    if (files?.length === 0) return;
    // A send owns a fixed batch. During a read, accept further pastes in order.
    if (this.current.busy && !this.reading) {
      // The next caption is editable already. Keep it from being sent without this picture.
      this.update({ ...this.current, rejected: true, error: "Picture not added. Add it again after the current message finishes." });
      return;
    }
    const { images } = this.current;
    if (!images.length && !this.reading) this.recipient = recipient;
    const intake: PictureReads = this.reading ?? { batches: [] };
    const pending = intake.batches.flat();
    if (!this.matches(recipient)) {
      intake.error = "Recipient changed. Remove the previous pictures before adding new ones.";
    } else if (!files) {
      intake.error = unreadable;
    } else if (files.some(f => !["image/png", "image/jpeg"].includes(f.type))) {
      intake.error = "Unsupported picture type. Choose PNG or JPEG.";
    } else if (images.length + pending.length + files.length > MAX_CHAT_IMAGES) {
      intake.error = "Choose up to four pictures.";
    } else if ([...pending, ...files].reduce((n, f) => n + f.size, 0) > MAX_CHAT_IMAGE_BYTES) {
      intake.error = "Pictures exceed 6 MB total. Choose smaller images.";
    } else {
      intake.batches.push(files);
    }
    if (this.reading) return intake.done;
    if (intake.error) {
      this.update({ ...this.current, rejected: true, error: intake.error });
      return;
    }
    this.reading = intake;
    this.update({ ...this.current, busy: true });
    intake.done = this.readBatches(intake);
    return intake.done;
  }
  private async readBatches(intake: PictureReads) {
    let { images } = this.current;
    // The iterator includes batches appended while the previous read was pending.
    for (const files of intake.batches) {
      try {
        const next = [...images, ...await Promise.all(files.map(read))];
        if (validChatImages(next)) images = next;
        else intake.error = limit;
      } catch {
        intake.error = unreadable;
      }
    }
    this.reading = undefined;
    this.update({ images, busy: false, ...(intake.error ? { rejected: true, error: intake.error } : {}) });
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
    if (this.current.rejected) {
      // The receipt belongs to the original batch, not the later paste.
      this.update({ ...(sent ? empty : this.current), busy: false, rejected: true,
        error: [error, this.current.error].filter(Boolean).join(" ") });
      return;
    }
    this.update(sent ? empty : { ...this.current, busy: false, ...(error ? { error } : {}) });
  }
}

const idle = new PictureDraft();
export function usePictures(draft = idle) {
  return useSyncExternalStore(draft.subscribe, draft.snapshot);
}

/** Hold the intended destination while the system picker is open. */
export function PicturePicker({ draft, recipient, disabled, documentAction }: {
  draft: PictureDraft; recipient: string | undefined; disabled: boolean; documentAction?: BasedMenuItem | undefined;
}) {
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<{ draft: PictureDraft; recipient: string | undefined } | null>(null);
  const choose = () => { target.current = { draft, recipient }; input.current?.click(); };
  return <>
    {documentAction && !disabled
      ? <BasedMenu label="Attach" variant="ghost" icon={<Icon name="attach" size={18} />} items={[
        { label: "Add pictures", description: limit, onSelect: choose }, documentAction,
      ]} />
      : <BasedIconButton label={documentAction ? "Attach" : "Add pictures"} icon={<Icon name={documentAction ? "attach" : "image"} size={18} />} disabled={disabled} onClick={choose} />}
    <input ref={input} hidden multiple type="file" accept="image/png,image/jpeg" disabled={disabled}
      onChange={event => {
        const chosen = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        const original = target.current;
        target.current = null;
        if (disabled || original?.draft !== draft || original.recipient !== recipient) return;
        void draft.addFiles(chosen, recipient);
      }} />
  </>;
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
