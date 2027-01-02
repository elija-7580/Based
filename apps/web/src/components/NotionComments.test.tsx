// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// „Continue comments“ ohne gespeichertes Token (#900): der Klick sagt, was fehlt.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";

const t = vi.hoisted(() => ({ saved: undefined as string | undefined, started: [] as string[] }));
vi.mock("../shell/notionTransport.js", async (load) => ({ ...(await load<object>()),
  notionToken: { has: async () => t.saved !== undefined, get: async () => t.saved, set: async () => undefined },
  notionTransport: async () => ({}),
}));
const paused = { k: "paused", state: { version: 1, phase: "running", scope: "pages", todo: ["a"], total: 2, rows: 0, added: 1, updated: 0, unanchored: 0, unknownBlocks: 0, attachments: 0, omitted: 0, shortened: 0, unreadableBlocks: 0, unreadable: [], unreadablePages: 0 } };
let status: object = paused;
vi.mock("../worker/notionCommentsClient.js", () => ({ notionComments: {
  subscribe: () => () => undefined, getStatus: () => status, dismiss: () => undefined, pause: () => undefined,
  start: async (s: { token: string }) => { t.started.push(s.token); },
} }));
const { CommentsStatusNote } = await import("./NotionComments.js");

let view: ReturnType<typeof mountView>;
const settle = () => new Promise((r) => setTimeout(r, 20));
beforeEach(() => { status = paused; t.saved = undefined; t.started = []; });
afterEach(() => view.close());

it("ohne Token nennt „Continue comments“ das fehlende Token, statt nichts zu tun", async () => {
  view = mountView(<CommentsStatusNote client={{} as StoreClient} />);
  view.press("Continue comments");
  await settle();
  expect(t.started).toEqual([]);
  expect(document.querySelector("[role=alert]")?.textContent).toMatch(/token/i);
});

it("mit gespeichertem Token geht es weiter, der Hinweis verschwindet", async () => {
  view = mountView(<CommentsStatusNote client={{} as StoreClient} />);
  view.press("Continue comments");
  await settle();
  t.saved = "ntn_x";
  view.press("Continue comments");
  await settle();
  expect(t.started).toEqual(["ntn_x"]);
  expect(document.querySelector("[role=alert]")).toBeNull();
});

it("voller Speicher: schon während des Laufs steht da, dass Based offen bleiben muss", () => {
  status = { ...paused, k: "running", unsaved: true };
  view = mountView(<CommentsStatusNote client={{} as StoreClient} />);
  expect(document.body.textContent).toMatch(/no room on this device/);
  expect(document.body.textContent).toMatch(/keep Based open/);
  view.close();
  status = { ...paused, k: "running" };
  view = mountView(<CommentsStatusNote client={{} as StoreClient} />);
  expect(document.body.textContent).toContain("You can close this and keep working.");
  expect(document.body.textContent).not.toMatch(/no room/);
});
