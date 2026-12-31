// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { Composer } from "./Composer.js";
import { PictureDraft } from "./PictureDraft.js";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const photo = () => new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], "private.png", { type: "image/png" });

function setup() {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const pictures = new PictureDraft(), send = vi.fn(() => false);
  const render = (recipient: string, disabled = false) => flushSync(() => root.render(
    <Composer showDetails={false} onSubmit={send} pictures={pictures} pictureRecipient={recipient} disabled={disabled} />));
  render("first");
  const button = () => host.querySelector<HTMLButtonElement>('button[aria-label="Attach"]')!;
  const input = () => host.querySelector<HTMLInputElement>('.composer-bar input[accept*="image/png,image/jpeg"]')!;
  const choose = (files: File[], field = input()) => {
    Object.defineProperty(field, "files", { configurable: true, value: files });
    flushSync(() => { field.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  return { host, render, pictures, send, button, input, choose, close: () => { root.unmount(); host.remove(); } };
}

it("lets a picture-only message start with a file selection, no automatic send or file name", async () => {
  const ui = setup();
  try {
    expect(ui.button()).toBeTruthy();
    expect(ui.input().accept).toContain("image/png,image/jpeg");
    expect(ui.input().accept).toContain(".pdf");
    expect(ui.input().multiple).toBe(true);
    const open = vi.spyOn(ui.input(), "click").mockImplementation(() => {});
    ui.button().click();
    expect(open).toHaveBeenCalledOnce();
    ui.choose([photo(), photo()]);
    await vi.waitFor(() => expect(ui.host.querySelectorAll("img")).toHaveLength(2));
    expect(ui.pictures.matches("first")).toBe(true);
    expect(ui.pictures.snapshot().images).toEqual([{ mimeType: "image/png", data: png }, { mimeType: "image/png", data: png }]);
    expect(ui.host.innerHTML).not.toContain("private.png");
    expect(ui.send).not.toHaveBeenCalled();
    ui.button().click();
    ui.choose([]);
    expect(ui.pictures.snapshot().images).toHaveLength(2);
    flushSync(() => ui.host.querySelector<HTMLButtonElement>('button[aria-label="Remove image 1"]')!.click());
    flushSync(() => ui.host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(ui.send).toHaveBeenCalledWith("");
    expect(ui.pictures.snapshot().images).toHaveLength(1);
  } finally { ui.close(); }
});

it("discards a delayed chooser result when the recipient changes and respects read-only state", () => {
  const ui = setup();
  try {
    const field = ui.input();
    ui.button().click();
    ui.render("second");
    ui.choose([photo()], field);
    expect(ui.pictures.snapshot()).toMatchObject({ images: [], busy: false });
    ui.render("second", true);
    expect(ui.button().disabled || ui.button().getAttribute("aria-disabled") === "true").toBe(true);
    expect(ui.input().disabled).toBe(true);
    expect(ui.send).not.toHaveBeenCalled();
  } finally { ui.close(); }
});

it("keeps the previous preview and blocks text-only fallback after a rejected selection", async () => {
  const ui = setup();
  try {
    ui.button().click();
    ui.choose([photo()]);
    await vi.waitFor(() => expect(ui.host.querySelectorAll("img")).toHaveLength(1));
    ui.button().click();
    ui.choose([new File(["other"], "other.heic", { type: "image/heic" })]);
    expect(ui.pictures.snapshot().rejected).toBe(true);
    expect(ui.host.querySelectorAll("img")).toHaveLength(1);
    expect(ui.host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    expect(ui.send).not.toHaveBeenCalled();
  } finally { ui.close(); }
});

it("blocks a changed target before sending without discarding the original picture", async () => {
  const ui = setup();
  try {
    ui.button().click();
    ui.choose([photo()]);
    await vi.waitFor(() => expect(ui.host.querySelector("img")).toBeTruthy());
    ui.render("second");
    const send = ui.host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(send.disabled).toBe(true);
    expect(ui.host.textContent).toContain("Recipient or model changed");
    flushSync(() => ui.host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(ui.send).not.toHaveBeenCalled();
    ui.render("first");
    expect(send.disabled).toBe(false);
    expect(ui.host.querySelector("img")).toBeTruthy();
  } finally { ui.close(); }
});
