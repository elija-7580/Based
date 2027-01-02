// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Die Liste zeichnet nur, was sich ändert. Gezählt statt gestoppt: jede Zeile fragt beim Zeichnen einmal `objectAttr`.
import type { MailAccount, MailApi, MailThreadSummary } from "@based/brain/mail";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MailScreen } from "./MailScreen.js";
import { areaSlot } from "../shell/areaSidebar.js";
import { MailStore, NEW_DRAFT } from "./store.js";

const drawn = vi.hoisted(() => [] as string[]);
vi.mock("../shell/objects.js", async (load) => {
  const real = await load<typeof import("../shell/objects.js")>();
  return { ...real, objectAttr: (kind: never, id: string) => { drawn.push(id); return real.objectAttr(kind, id); } };
});

const account = { id: "a", name: "Work", email: "ann@work.example", user: "ann@work.example", imap: { host: "imap", port: 993, secure: true }, smtp: { host: "smtp", port: 465, secure: true }, state: "connected", unread: 0 } as unknown as MailAccount;
const threads = Array.from({ length: 6 }, (_, i): MailThreadSummary => ({ id: `t${i}`, accountId: "a", subject: `Subject ${i}`, participants: [{ address: `p${i}@x.example` }], snippet: "Text", date: Date.now() - i * 60_000, count: 1, unread: false, flagged: false, hasAttachments: false, messageIds: [`m${i}`] }));
const api = {
  accounts: async () => [account], folders: async () => [{ accountId: "a", path: "INBOX", name: "INBOX", role: "inbox", unread: 0, total: 6 }],
  threads: async () => ({ threads, more: false }), wait: () => new Promise(() => undefined),
} as unknown as MailApi;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

it("Zeiger und Entwurf zeichnen nicht die ganze Liste neu", async () => {
  const store = new MailStore({ api });
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  flushSync(() => root.render(<MailScreen onNavigate={() => undefined} store={store} />));
  await vi.waitFor(() => expect(document.querySelectorAll("[data-testid=mail-row]")).toHaveLength(6));
  flushSync(() => store.setCursor("t3"));
  await new Promise((r) => setTimeout(r, 50));
  drawn.length = 0;
  flushSync(() => store.setCursor("t4"));
  // Nur die alte und die neue Zeile (und wer dadurch den Tab-Halt wechselt – dieselben zwei).
  expect([...new Set(drawn)].sort()).toEqual(["t3", "t4"]);
  expect(document.querySelector("[data-cursor]")?.getAttribute("data-thread")).toBe("t4");
  flushSync(() => store.compose("new"));
  drawn.length = 0;
  for (const text of ["a", "ab", "abc"]) flushSync(() => store.updateDraft(NEW_DRAFT, { text }));
  expect(store.getState().drafts[NEW_DRAFT]?.text).toBe("abc");
  expect(drawn).toEqual([]);
  flushSync(() => root.unmount());
}, 30_000);

it("Einstellungen und Signatur stehen im Menü des Kontos, nicht als Zeilen in der Spalte", async () => {
  const other = { ...account, id: "b", name: "Private", email: "ann@home.example" };
  const store = new MailStore({ api: { ...api, accounts: async () => [{ ...account, unread: 3 }, other] } as unknown as MailApi });
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const slot = document.body.appendChild(document.createElement("div"));
  flushSync(() => areaSlot.set(slot));
  flushSync(() => root.render(<MailScreen onNavigate={() => undefined} store={store} />));
  await vi.waitFor(() => expect(host.querySelectorAll("[data-testid=mail-row]")).toHaveLength(6));
  await vi.waitFor(() => expect(slot.querySelectorAll("[data-testid=mail-account]")).toHaveLength(2));
  expect(slot.textContent).not.toMatch(/Settings|Signature|Manage/);
  const work = slot.querySelector<HTMLElement>("[data-testid=mail-account]")!;
  flushSync(() => work.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })));
  const entries = [...document.querySelectorAll<HTMLElement>(".nf-menu [role=menuitem]")];
  expect(entries.map((e) => e.textContent)).toEqual(["Account settings", "Signature…"]);
  flushSync(() => root.unmount());
  flushSync(() => areaSlot.set(null));
}, 30_000);
