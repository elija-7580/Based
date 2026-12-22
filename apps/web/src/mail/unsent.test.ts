// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { MailAccount, MailApi } from "@based/brain/mail";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { draftHasText, MailStore, NEW_DRAFT, type MailDraft } from "./store.js";
import { packUnsent, unpackUnsent } from "./unsent.js";

const draft = (patch: Partial<MailDraft> = {}): MailDraft => ({ mode: "reply", accountId: "a", to: "p@x.example", cc: "", bcc: "", showCc: false, subject: "Re: Hi", text: "Thanks!\n> Hi", initial: "\n> Hi", replyTo: "m1", ...patch });

describe("angefangene Mails überstehen ein Neuladen", () => {
  it("legt nur Entwürfe mit eigenem Text ab, ohne Dateien, und liest nur Passendes zurück", () => {
    const file = { name: "a.pdf", size: 3 } as unknown as File;
    const raw = packUnsent({ t1: draft(), t2: draft({ text: "\n> Hi" }), [NEW_DRAFT]: draft({ mode: "new", to: "", subject: "", text: "", initial: "", files: [file] }), t3: draft({ text: "With file\n> Hi", files: [file] }) }, draftHasText);
    const back = unpackUnsent(raw, ["a"]);
    expect(Object.keys(back).sort()).toEqual(["t1", "t3"]);
    expect(back.t1).toMatchObject({ mode: "reply", text: "Thanks!\n> Hi", replyTo: "m1" });
    expect(back.t3!.files).toBeUndefined();
    // Konto inzwischen entfernt, kaputte oder fremde Ablage: nichts.
    expect(unpackUnsent(raw, ["b"])).toEqual({});
    expect(unpackUnsent("{not json", ["a"])).toEqual({});
    expect(unpackUnsent(JSON.stringify({ x: { mode: "reply", accountId: "a" }, y: 5, z: null }), ["a"])).toEqual({});
    expect(packUnsent({}, draftHasText)).toBe("");
  });

  describe("im Speicher", () => {
    const mem = new Map<string, string>();
    const shelf = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
    const had = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    beforeEach(() => { mem.clear(); Object.defineProperty(globalThis, "sessionStorage", { value: shelf, configurable: true }); });
    afterEach(() => { if (had) Object.defineProperty(globalThis, "sessionStorage", had); else delete (globalThis as { sessionStorage?: unknown }).sessionStorage; });

    const account = { id: "a", name: "Work", email: "ann@work.example", user: "ann@work.example" } as MailAccount;
    const api = { accounts: async () => [account], folders: async () => [], threads: async () => ({ threads: [], cursor: 0 }), wait: () => new Promise(() => undefined) } as unknown as MailApi;
    const start = async () => {
      const store = new MailStore({ api, unsentScope: "https://server.example", hidden: () => true, onVisibility: () => () => undefined, sleep: () => new Promise(() => undefined) });
      await store.init();
      return store;
    };

    it("eine neue Nachricht steht nach dem Neuladen wieder da; gesendet oder verworfen ist sie auch aus der Ablage weg", async () => {
      const first = await start();
      first.compose("new");
      first.updateDraft(NEW_DRAFT, { to: "kim@x.example", subject: "Offer", text: "Hello Kim" });
      first.closeComposer();
      expect([...mem.keys()]).toEqual(["based:mail-unsent:https://server.example"]);
      first.dispose();

      const second = await start();
      expect(second.getState().drafts[NEW_DRAFT]).toMatchObject({ to: "kim@x.example", subject: "Offer", text: "Hello Kim" });
      second.compose("new");
      expect(second.getState().composing).toBe(NEW_DRAFT);
      second.closeComposer(true);
      expect(mem.size).toBe(0);
      second.dispose();
      expect((await start()).getState().drafts).toEqual({});
    });
  });
});
