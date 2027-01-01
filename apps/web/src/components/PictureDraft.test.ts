// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { MAX_CHAT_IMAGE_BYTES, validChatImages } from "@based/brain";
import { expect, it, vi } from "vitest";
import { PictureDraft } from "./PictureDraft.js";

const png = "iVBORw0KGgoAAAANSUhEUg==";
const jpeg = "/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==";
function file(data: string) {
  return new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "clipboard", { type: data === png ? "image/png" : "image/jpeg" });
}
function paste(files: File[], items: Partial<DataTransferItem>[] = []) {
  const preventDefault = vi.fn();
  const event = { clipboardData: { files, items }, preventDefault } as unknown as Parameters<PictureDraft["paste"]>[0];
  return { event, preventDefault };
}

it("keeps two quick pastes in order and stays busy until both are ready", async () => {
  const draft = new PictureDraft();
  const ready: number[] = [];
  draft.subscribe(() => { if (!draft.snapshot().busy) ready.push(draft.snapshot().images.length); });
  const first = draft.paste(paste([file(png)]).event);
  const second = draft.paste(paste([file(jpeg)]).event);
  expect(draft.snapshot().busy).toBe(true);
  await Promise.all([first, second]);
  expect(draft.snapshot().images.map(i => i.data)).toEqual([png, jpeg]);
  expect(ready).toEqual([2]);
});

it("reads image items synchronously when files is empty, without duplicating files or swallowing text", async () => {
  const draft = new PictureDraft();
  const item = { kind: "file", type: "image/png", getAsFile: vi.fn(() => file(png)) };
  const onlyItems = paste([], [item]);
  const pending = draft.paste(onlyItems.event);
  expect(onlyItems.preventDefault).toHaveBeenCalledOnce();
  expect(item.getAsFile).toHaveBeenCalledOnce();
  await pending;
  await draft.paste(paste([file(jpeg)], [item]).event);
  expect(item.getAsFile).toHaveBeenCalledOnce();
  expect(draft.snapshot().images.map(i => i.data)).toEqual([png, jpeg]);
  const text = paste([], [{ kind: "string", type: "text/plain" }]);
  await draft.paste(text.event);
  expect(text.preventDefault).not.toHaveBeenCalled();
});

it("rejects overflow while a batch is being read without losing its earlier pictures", async () => {
  const draft = new PictureDraft();
  await Promise.all([draft.paste(paste([file(png), file(png), file(png)]).event),
    draft.paste(paste([file(jpeg), file(jpeg)]).event)]);
  expect(draft.snapshot().images).toHaveLength(4);
  expect(validChatImages(draft.snapshot().images)).toBe(true);
  expect(validChatImages([...draft.snapshot().images, draft.snapshot().images[0]])).toBe(false);
  expect(draft.snapshot().problems).toEqual([{ name: "clipboard", reason: "Choose up to four pictures." }]);
  expect(draft.snapshot()).toMatchObject({ busy: false, rejected: true });
  draft.dismissRejected();
  draft.remove(3);
  await draft.paste(paste([file(jpeg)]).event);
  expect(draft.snapshot().images).toHaveLength(4);
  expect(draft.snapshot().error).toBeUndefined();
});

it("never appends another recipient's image or changes the batch already being sent", async () => {
  const draft = new PictureDraft();
  const first = draft.paste(paste([file(png)]).event, "first");
  const second = draft.paste(paste([file(jpeg)]).event, "second");
  await Promise.all([first, second]);
  expect(draft.snapshot().images.map(i => i.data)).toEqual([png]);
  expect(draft.matches("first")).toBe(true);
  expect(draft.snapshot().rejected).toBe(true);
  draft.dismissRejected();
  draft.begin("Look");
  const sending = draft.snapshot();
  await draft.paste(paste([file(jpeg)]).event, "first");
  expect(draft.snapshot().images).toBe(sending.images);
  expect(draft.snapshot()).toMatchObject({ busy: true, caption: "Look", rejected: true });
  draft.dismissRejected();
  expect(draft.snapshot().rejected).toBe(true);
  draft.finish(true);
  expect(draft.snapshot()).toMatchObject({ images: [], busy: false, rejected: true });
  expect(draft.snapshot().error).toBeTruthy();
  await draft.paste(paste([file(jpeg)]).event, "second");
  expect(draft.snapshot().images.map(i => i.data)).toEqual([jpeg]);
  expect(draft.matches("second")).toBe(true);
  expect(draft.snapshot().rejected).toBeFalsy();
});

it("keeps the original batch and the paste decision if the send fails", async () => {
  const draft = new PictureDraft();
  await draft.paste(paste([file(png)]).event, "first");
  draft.begin("Look");
  const sent = draft.snapshot().images;
  await draft.paste(paste([file(jpeg)]).event, "second");
  draft.finish(false, "Server offline");
  expect(draft.snapshot()).toMatchObject({ busy: false, rejected: true, caption: "Look" });
  expect(draft.snapshot().error).toContain("Server offline");
  expect(draft.snapshot().images).toBe(sent);
  expect(draft.matches("second")).toBe(false);
  draft.edited();
  expect(draft.snapshot().rejected).toBe(true);
  draft.dismissRejected();
  expect(draft.snapshot().rejected).toBeFalsy();
  expect(draft.snapshot().images).toBe(sent);
  expect(draft.matches("first")).toBe(true);
});

it("does not allow a caption alone when clipboard image data cannot be read", async () => {
  const draft = new PictureDraft();
  const broken = paste([], [{ kind: "file", type: "image/png", getAsFile: () => null }]);
  await draft.paste(broken.event);
  expect(broken.preventDefault).toHaveBeenCalledOnce();
  expect(draft.snapshot()).toMatchObject({ busy: false, rejected: true, images: [] });
});

it("keeps the previous draft on a size error and reads the next valid paste after a corrupt file", async () => {
  const draft = new PictureDraft();
  await draft.paste(paste([file(png)]).event);
  const large = new File([], "large.png", { type: "image/png" });
  Object.defineProperty(large, "size", { value: 6 * 1024 * 1024 + 1 });
  await draft.paste(paste([large]).event);
  expect(draft.snapshot().rejected).toBe(true);
  expect(draft.snapshot().images.map(i => i.data)).toEqual([png]);
  draft.dismissRejected();
  const bad = new File(["bad"], "broken.png", { type: "image/png" });
  await Promise.all([draft.paste(paste([bad]).event), draft.paste(paste([file(jpeg)]).event)]);
  expect(draft.snapshot().images.map(i => i.data)).toEqual([png, jpeg]);
  expect(draft.snapshot()).toMatchObject({ busy: false, rejected: true });
});

it("accepts exactly 6 MiB together, rejects one more byte, and lets the user replace a single image", async () => {
  const draft = new PictureDraft();
  const first = file(png), second = file(jpeg);
  expect(MAX_CHAT_IMAGE_BYTES).toBe(6 * 1024 * 1024);
  const bytes = MAX_CHAT_IMAGE_BYTES - first.size;
  const padded = (extra: number) => new File([second, new Uint8Array(bytes + extra - second.size)], "last.jpg", { type: "image/jpeg" });
  await draft.addFiles([first, padded(-1)]);
  expect(validChatImages(draft.snapshot().images)).toBe(true);
  const kept = draft.snapshot().images[1];
  await draft.addFiles([padded(1)], undefined, kept);
  expect(draft.snapshot().images[1]).toBe(kept);
  expect(draft.snapshot().problems?.[0]?.reason).toContain("6 MB total");
  const original = draft.snapshot().images[0];
  draft.remove(1);
  await draft.addFiles([padded(0)], undefined, draft.snapshot().problems?.[0]);
  expect(draft.snapshot().rejected).toBeFalsy();
  expect(draft.snapshot().images).toHaveLength(2);
  expect(validChatImages(draft.snapshot().images)).toBe(true);
  expect(JSON.stringify({ images: draft.snapshot().images }).length).toBeLessThan(9 * 1024 * 1024);
  await draft.addFiles([second], undefined, draft.snapshot().images[1]);
  expect(draft.snapshot().images[0]).toBe(original);
  expect(draft.snapshot().images[1]?.data).toBe(jpeg);
});
