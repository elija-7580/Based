// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Ein begonnener Kommentar steht mit seinem Gespräch wieder da, bis er gesendet oder verworfen ist, je Seite getrennt.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PageComment } from "@based/sync";
import type { StoreClient } from "../worker/client.js";
import { PageDiscussion } from "./PageDiscussion.js";

const comment = (id: string, body: string) => ({ id, name: "Ann", body, atMs: 1, canEdit: true, canDelete: true, canResolve: true }) as PageComment;
let host: HTMLElement, root: Root, comments: PageComment[], sent: Record<string, unknown>[], release: (() => void) | undefined;
const state = {};
const client = {
  subscribe: () => () => undefined, getState: () => ({ agents: state }),
  agents: async (q: { message?: Record<string, unknown> }) => {
    if (!q.message) return { comments, canComment: true };
    sent.push(q.message);
    await new Promise<void>((done) => { release = done; });
    return undefined;
  },
} as unknown as StoreClient;
const settled = () => new Promise((r) => setTimeout(r, 20));
const open = async (pageID = "p1") => {
  root = createRoot(host);
  flushSync(() => root.render(<PageDiscussion key={pageID} client={client} pageID={pageID} place={document.getElementById("place")} />));
  await settled();
  flushSync(() => host.querySelector("button")!.click());
  await settled();
};
const gone = async () => { await settled(); root.unmount(); };
const field = () => document.querySelector<HTMLTextAreaElement>("#place textarea");
const type = (text: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
  field()!.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (label: string) => flushSync(() => [...document.querySelectorAll<HTMLButtonElement>("#place button")].find((b) => b.textContent?.trim().startsWith(label))!.click());

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  sessionStorage.clear();
  comments = [comment("c1", "first")]; sent = [];
  document.body.innerHTML = `<main></main><div id="place"></div>`;
  host = document.querySelector("main")!;
});
afterEach(() => { root.unmount(); vi.unstubAllGlobals(); });

it("keeps an unsent reply with its thread, for its page only", async () => {
  await open(); press("Reply"); type("a longer reply"); await gone();
  await open("p2");
  expect(field()!.value).toBe("");
  await gone(); await open();
  expect(field()!.value).toBe("a longer reply");
  press("Post reply");
  await settled();
  expect(sent).toEqual([{ body: "a longer reply", threadID: "c1" }]);
});

it("does not bring a comment back that was sent while the page was left, or closed", async () => {
  await open(); type("a longer comment"); press("Post comment");
  await settled(); root.unmount(); release!(); await settled();
  await open();
  expect(field()!.value).toBe("");
  type("never mind"); press("Close");
  await gone(); await open();
  expect(field()!.value).toBe("");
});

it("keeps a changed comment, also when it was deleted meanwhile", async () => {
  await open();
  flushSync(() => document.querySelector<HTMLElement>('[aria-label^="Actions for comment"]')!.click());
  await settled();
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((x) => x.textContent?.includes("Edit"))!.click());
  type("first, and more"); await gone(); await open();
  expect(field()!.value).toBe("first, and more");
  await gone();
  comments = [];
  await open();
  expect(field()!.value).toBe("first, and more");
  expect(document.body.textContent).toContain("This comment was deleted");
});
