// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useSyncExternalStore, type ClipboardEvent } from "react";
import { MAX_CHAT_IMAGES, MAX_CHAT_IMAGE_BYTES, validChatImages, type ChatImage } from "@based/brain";
import { pastedSecret } from "@based/brain/secrets";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { AttachmentPicker } from "./AttachmentPicker.js";

export { chatPictureRecipient } from "../chat/attachmentTarget.js";

const accept = "image/png,image/jpeg";
const limits = "Up to four PNG or JPEG pictures · 6 MB total";
const unreadable = "Couldn’t read the picture. Try another PNG or JPEG.";
type Problem = { name: string; reason: string };
type PictureState = { images: readonly ChatImage[]; busy: boolean; rejected?: boolean; problems?: readonly Problem[]; error?: string; caption?: string };
const empty: PictureState = { images: [], busy: false };
type Replacement = ChatImage | Problem;
type PictureReads = { queue: { file: File; replace?: Replacement | undefined }[]; problems: Problem[]; done?: Promise<void> };

export function isPicture(file: File) {
  return file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|svg)$/i.test(file.name);
}

function pictureType(file: File) {
  if (file.type && file.type !== "application/octet-stream") return file.type;
  return /\.png$/i.test(file.name) ? "image/png" : /\.jpe?g$/i.test(file.name) ? "image/jpeg" : undefined;
}

function read(file: File): Promise<ChatImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => reject(new Error("Cannot read this image."));
    reader.onload = () => resolve({ mimeType: pictureType(file) as ChatImage["mimeType"], data: String(reader.result).split(",")[1] ?? "" });
    reader.readAsDataURL(file);
  });
}

// Clipboard items are readable only during the paste event. A browser can expose
// the same image in both lists, so use items only if files supplied no images.
export function transferFiles(data: DataTransfer) {
  const files = Array.from(data.files ?? []);
  if (files.length) return files;
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") continue;
    try {
      const file = item.getAsFile();
      if (!file) return null;
      files.push(file);
    } catch { return null; }
  }
  return files;
}

function problem(file: File, reason: string): Problem {
  return { name: !file.name || pastedSecret(file.name) ? "Picture" : file.name, reason };
}
function bytes(image: ChatImage) {
  return image.data.length / 4 * 3 - (image.data.endsWith("==") ? 2 : image.data.endsWith("=") ? 1 : 0);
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
    const files = transferFiles(event.clipboardData);
    if (files?.length === 0) return;
    event.preventDefault();
    return this.addFiles(files, recipient);
  }
  rejectDuringSend() {
    this.update({ ...this.current, rejected: true, error: "File not added. Add it again after the current message finishes." });
  }
  async addFiles(files: readonly File[] | null, recipient?: string, replace?: Replacement) {
    if (files?.length === 0) return;
    // A send owns a fixed batch. During a read, accept further pastes in order.
    if (this.current.busy && !this.reading) {
      // The next caption is editable already. Keep it from being sent without this picture.
      this.rejectDuringSend();
      return;
    }
    const { images, problems = [] } = this.current;
    if (replace && !(images.includes(replace as ChatImage) || problems.includes(replace as Problem))) return;
    if (!images.length && !this.reading) this.recipient = recipient;
    const intake: PictureReads = this.reading ?? { queue: [], problems: problems.filter(p => p !== replace) };
    if (!files) intake.problems.push({ name: "Clipboard", reason: "Cannot read this file. Try choosing it instead." });
    for (const file of files ?? []) {
      const type = pictureType(file);
      if (!this.matches(recipient)) intake.problems.push(problem(file, "Recipient changed. Remove the previous pictures before adding new ones."));
      else if (type !== "image/png" && type !== "image/jpeg") intake.problems.push(problem(file, "Unsupported picture type. Choose PNG or JPEG."));
      else intake.queue.push({ file, replace });
    }
    if (this.reading) return intake.done;
    this.reading = intake;
    if (intake.queue.length) this.update({ ...this.current, busy: true });
    intake.done = this.readBatches(intake);
    return intake.done;
  }
  private async readBatches(intake: PictureReads) {
    let { images } = this.current;
    // The iterator includes batches appended while the previous read was pending.
    for (const { file, replace } of intake.queue) {
      const kept = images.filter(image => image !== replace);
      if (kept.length >= MAX_CHAT_IMAGES) {
        intake.problems.push(problem(file, "Choose up to four pictures."));
        continue;
      }
      if (kept.reduce((sum, image) => sum + bytes(image), file.size) > MAX_CHAT_IMAGE_BYTES) {
        intake.problems.push(problem(file, "Pictures exceed 6 MB total. Choose a smaller image."));
        continue;
      }
      try {
        const image = await read(file);
        if (!validChatImages([image])) intake.problems.push(problem(file, unreadable));
        else images = kept.length === images.length ? [...images, image] : images.map(i => i === replace ? image : i);
      } catch {
        intake.problems.push(problem(file, unreadable));
      }
    }
    this.reading = undefined;
    this.show(images, intake.problems);
  }
  private show(images: readonly ChatImage[], problems: readonly Problem[]) {
    this.update({ images, busy: false, ...(problems.length ? { problems, rejected: true } : {}) });
  }
  dismissRejected(problem?: Problem) {
    if (!this.current.busy && this.current.rejected) this.show(this.current.images, problem ? this.current.problems?.filter(p => p !== problem) ?? [] : []);
  }
  edited() {
    if (!this.current.busy && !this.current.rejected && this.current.caption !== undefined) this.update({ images: this.current.images, busy: false });
  }
  remove(index: number) {
    if (!this.current.busy) this.show(this.current.images.filter((_, i) => i !== index), this.current.problems ?? []);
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

type Props = { draft: PictureDraft; recipient: string | undefined; disabled: boolean };

/** Hold the intended destination while the system picker is open. */
export function PicturePicker({ draft, recipient, disabled }: Props) {
  return <AttachmentPicker draft={draft} recipient={recipient} disabled={disabled} multiple accept={accept}
    label="Add pictures" icon="image" tooltip={limits} onChoose={files => void draft.addFiles(files, recipient)} />;
}

export function PictureStrip({ draft, recipient, disabled, issue }: Props & { issue: string | undefined }) {
  const { images, busy, error, rejected, problems } = usePictures(draft);
  const replace = (original: Replacement, label: string) => <AttachmentPicker draft={original} recipient={recipient} disabled={disabled || busy} accept={accept}
    label={"Replace " + label} icon="turnInto" tooltip={"Replace picture · " + limits} onChoose={files => void draft.addFiles(files, recipient, original)} />;
  return <>
    {images.length > 0 && <div role="group" aria-label="Attached images">
      {images.map((image, i) => <div key={i} className="attachment-row">
        <img className="attachment-thumbnail" alt={"Image " + (i + 1)} src={"data:" + image.mimeType + ";base64," + image.data} />
        <div className="attachment-info">
          <span>{image.mimeType === "image/png" ? "PNG" : "JPEG"} · {Math.ceil(bytes(image) / 1024).toLocaleString("en-US")} KB</span>
          <span className="t-desc">{issue ? "Picture on hold" : "Sends the picture with this message only"}</span>
        </div>
        {replace(image, "image " + (i + 1))}
        <BasedIconButton label={"Remove image " + (i + 1)} icon={<Icon name="close" size={20} />} disabled={disabled || busy} onClick={() => draft.remove(i)} />
      </div>)}
      {issue && <div role="status" className="t-desc">{issue}</div>}
    </div>}
    {busy && draft.snapshot().caption === undefined && <div role="status" className="t-desc">Reading pictures…</div>}
    {problems?.map((p, index) => <div className="attachment-row" key={index}>
      <div className="attachment-info" role="alert"><bdi>{p.name}</bdi><span className="t-desc">{p.reason}</span></div>
      {replace(p, p.name)}
      <BasedIconButton label={"Remove " + p.name} icon={<Icon name="close" size={20} />} disabled={busy} onClick={() => draft.dismissRejected(p)} />
    </div>)}
    {error && <div role="alert" className="t-desc composer-error">{error}</div>}
    {rejected && <BasedButton variant="ghost" label={images.length ? "Keep current pictures" : "Continue without pictures"}
      disabled={busy} onClick={() => draft.dismissRejected()} />}
  </>;
}

const drafts = new WeakMap<object, PictureDraft>();
export function picturesFor(scope: object): PictureDraft {
  let draft = drafts.get(scope);
  if (!draft) drafts.set(scope, draft = new PictureDraft());
  return draft;
}
