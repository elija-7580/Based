// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { MailAccount, MailApi } from "@based/brain/mail";
import { setSystemUI, type SystemUI } from "@based/ui/native";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MailStore } from "../mail/store.js";
import type { NativeForm, NativeItem } from "./nativeForm.js";
import { NativeMailAccount } from "./NativeMailAccount.js";
import { NativeSignature } from "./NativeMailSignature.js";

type Screens = { act(part: string, name: string, ...values: unknown[]): unknown };
const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: Screens };
const line = (t: string) => ({ kind: "text", runs: [{ t }] });
let form: NativeForm | null = null, confirm: ReturnType<typeof vi.fn>, store: MailStore, end: () => void = () => undefined;

beforeEach(() => {
  form = null;
  confirm = vi.fn(async () => false);
  setSystemUI({ confirm } as unknown as SystemUI);
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { part?: string; model: NativeForm | null }) => { if (m.part === "form") form = m.model; return true; } } } };
});
afterEach(() => { end(); end = () => undefined; setSystemUI(undefined); delete shell.webkit; delete shell.basedShell; });

const updateAccount = vi.fn(async (_id: string, patch: object) => ({ ...account(), ...patch }));
const server = { host: "mail.x.example", port: 993, secure: true };
const account = () => ({ id: "a", name: "a", email: "a@x.example", user: "a@x.example", senderName: "", imap: server, smtp: server, state: "connected", unread: 0, signature: { text: "Alt", html: "<div>Alt</div>" } }) as unknown as MailAccount;
async function mount(view: (store: MailStore) => ReactNode) {
  updateAccount.mockClear();
  store = new MailStore({ api: { accounts: async () => [account()], folders: async () => [], threads: async () => ({ threads: [], more: false }), updateAccount } as unknown as MailApi });
  await store.init();
  const root = createRoot(document.createElement("main"));
  flushSync(() => root.render(view(store)));
  end = () => { flushSync(() => root.unmount()); store.dispose(); };
}
const say = (name: string, ...values: unknown[]) => { let said: unknown; flushSync(() => { said = shell.basedScreens.act("form", name, ...values); }); return said; };
const item = (id: string) => form!.sections.flatMap((s) => s.items).find((x) => x.id === id) as NativeItem & { rev?: number; lines?: unknown; value?: string; filled?: true };
const signature = async () => { await mount((s) => <NativeSignature store={s} />); flushSync(() => store.showSignatureDialog("a")); await vi.waitFor(() => expect(item("rich:signature")).toBeDefined()); };

it("sagt der Hülle, dass HTML den formatierten Text ersetzt hat", async () => {
  await signature();
  expect(item("rich:signature").rev).toBe(0);
  say("lines", "rich:signature", [line("Alt?")]);
  // Was die Hand schreibt, kommt nicht als neue Fassung zurück.
  expect(item("rich:signature").rev).toBe(0);
  say("set", "way", "html");
  say("set", "html:signature", "<div>Neu</div>");
  // Eine verspätete Zeile ersetzt das neuere HTML nicht.
  expect(say("lines", "rich:signature", [line("Alt!")])).toBe(true);
  expect(item("html:signature").value).toBe("<div>Neu</div>");
  say("set", "way", "rich");
  expect(item("rich:signature").lines).toEqual([line("Neu")]);
  expect(item("rich:signature").rev).toBeGreaterThan(0);
});

it("eine verspätete Zeile gilt dem Platz, an dem sie geschrieben wurde", async () => {
  await signature();
  say("set", "slot", "replySignature");
  say("lines", "rich:signature", [line("Alt!")]);
  expect(item("text:replySignature").value).toBe("");
  say("save");
  await vi.waitFor(() => expect(updateAccount).toHaveBeenCalledWith("a", { signature: { text: "", html: "<div>Alt!</div>" } }));
});

it("fragt, bevor eine geänderte Signatur verloren geht", async () => {
  await signature();
  say("lines", "rich:signature", [line("Neu")]);
  say("close");
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  await Promise.resolve();
  expect(store.getState().signatureDialog).toBe("a");
  confirm.mockImplementation(async () => true);
  // Ein Tipp, der mit der Antwort zusammenfällt, darf die nächste Frage nicht verhindern.
  say("close");
  await new Promise((r) => setTimeout(r, 30));
  say("close");
  await vi.waitFor(() => { expect(store.getState().signatureDialog).toBeUndefined(); });
});

it("schließt eine unveränderte Signatur ohne Frage", async () => {
  await signature();
  say("close");
  expect(confirm).not.toHaveBeenCalled();
  expect(store.getState().signatureDialog).toBeUndefined();
});

it("fragt auch am geänderten Konto, und zeigt nach der Signatur, dass das Passwort noch dasteht", async () => {
  await mount((s) => <><NativeMailAccount dialog={{ mode: "edit", id: "a" }} accounts={[account()]} store={s} /><NativeSignature store={s} /></>);
  const shut = vi.spyOn(store, "showAccountDialog");
  await vi.waitFor(() => expect(item("password")).toBeDefined());
  expect(form!.dirty).toBeUndefined();
  expect(item("password").filled).toBeUndefined();
  say("set", "password", "neu");
  say("press", "signature");
  await vi.waitFor(() => expect(form?.title).toBe("Signature"));
  say("close");
  await vi.waitFor(() => expect(form?.title).toBe("Edit a"));
  expect(item("password")).toMatchObject({ value: "", filled: true });
  expect(form!.dirty).toBe(true);
  shut.mockClear();
  say("close");
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(shut).not.toHaveBeenCalled();
});
