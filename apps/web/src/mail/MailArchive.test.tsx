// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { MailThreadSummary } from "@based/brain/mail";
import { ImportMailDialog, previewMailFiles } from "./MailArchive.js";
import { GmailLabelsButton } from "./GmailLabels.js";
import type { MailState, MailStore } from "./store.js";

const { access } = vi.hoisted(() => ({ access: vi.fn(async () => ({ url: "https://based.invalid", token: "synthetic" })) }));
vi.mock("./store.js", () => ({ serverAccess: access }));

const account = { id: "a", email: "test@example.org", state: "connected", imap: { host: "imap.gmail.com" }, smtp: { host: "smtp.gmail.com" } };
const state = { selection: { accountId: account.id }, accounts: [account], folders: [] } as unknown as MailState;
const file = (raw: string) => {
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  return { name: "fixture.eml", size: bytes.length, arrayBuffer: async () => bytes.buffer } as File;
};
const eml = "From: =?UTF-8?Q?M=C3=BCller?= <a@example.org>\r\nSubject: <img src=x>\r\n\r\n<script>bad()</script>\r\n";
const button = (text: string) => Array.from(document.querySelectorAll("button")).find(b => b.textContent?.trim() === text)!;
const click = (el: HTMLElement) => flushSync(() => el.click());
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function setup() {
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const refresh = vi.fn();
  const store = { refresh, notify: vi.fn(), select: vi.fn() } as unknown as MailStore;
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  return { root, store, refresh, send, close: () => { root.unmount(); host.remove(); Object.assign(proto, { showModal, close }); } };
}

it("previews bytes without interpreting HTML and rejects the whole selection if one file fails", async () => {
  const preview = await previewMailFiles([file(eml), file(eml)]);
  expect(preview).toHaveLength(2);
  expect(preview[0]).toMatchObject({ raw: eml, subject: "<img src=x>", from: "Müller <a@example.org>" });
  await expect(previewMailFiles([file(eml), file("not mail")])).rejects.toThrow();
  await expect(previewMailFiles(Array(201).fill(file(eml)))).rejects.toThrow(/200/);
});

it("requires user confirmation after preview and shows the exact destination and counts", async () => {
  const { root, store, send, close } = setup();
  send.mockResolvedValue(Response.json({ imported: 1, duplicates: 0, remaining: 0 }));
  try {
    flushSync(() => root.render(<ImportMailDialog s={state} store={store} onClose={vi.fn()} />));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [file(eml)] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(document.body.textContent).toContain("Müller"));
    expect(document.querySelector("img,script")).toBeNull();
    expect(document.body.textContent).toContain("test@example.org / Based imports");
    expect(button("Import").disabled).toBe(true);
    expect(send).not.toHaveBeenCalled();
    click(document.querySelector<HTMLElement>('input[type="checkbox"],[role="checkbox"]')!);
    click(button("Import"));
    await vi.waitFor(() => expect(document.body.textContent).toContain("1 imported"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(send.mock.calls[0]![1]!.body))).toEqual({
      accountId: account.id, email: account.email, path: "Based imports", create: true, confirmed: true, messages: [btoa(eml)],
    });
    click(button("Open folder"));
    expect(store.select).toHaveBeenCalledWith({ accountId: account.id, view: "Based imports", q: "", unreadOnly: false });
  } finally { close(); }
});

it("offers partial Gmail label membership actions only for a single Gmail account", async () => {
  const { root, store, refresh, send, close } = setup();
  const rows = [{ accountId: account.id, messageIds: ["m1", "m2"] }] as MailThreadSummary[];
  send.mockResolvedValueOnce(Response.json({ labels: [{ name: "Customer", state: "some" }] }))
    .mockResolvedValueOnce(Response.json({ labels: [{ name: "Customer", state: "all" }] }));
  try {
    flushSync(() => root.render(<GmailLabelsButton rows={[...rows, { ...rows[0]!, accountId: "b" }]} s={state} store={store} />));
    expect(button("Labels")).toBeUndefined();
    flushSync(() => root.render(<GmailLabelsButton rows={rows} s={state} store={store} />));
    click(button("Labels"));
    await vi.waitFor(() => expect(document.body.textContent).toContain("Some messages"));
    click(button("Add to all"));
    await vi.waitFor(() => expect(document.body.textContent).not.toContain("Some messages"));
    expect(button("Remove")).toBeDefined();
    expect(JSON.parse(String(send.mock.calls[1]![1]!.body))).toEqual({ ids: ["m1", "m2"], change: { label: "Customer", add: true } });
    click(button("Done"));
    expect(refresh).toHaveBeenCalledOnce();
  } finally { close(); }
});
