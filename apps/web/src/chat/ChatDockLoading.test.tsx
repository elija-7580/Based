// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { lazy, Suspense, useEffect, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { History, Route } from "../shell/router.js";
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { ChatDock } from "./ChatDock.js";
import { ChatDockLoading } from "./ChatDockLoading.js";
import { isChatPanelOpen, openChatPanel, setChatPanelOpen, setMainInPanel, toggleChatPanel } from "./panel.js";

const controller = { getState: () => ({ chatID: "recent" }), follow: () => undefined };
vi.mock("./runtime.js", async () => ({ ...await import("./panel.js"), chatController: () => controller }));
vi.mock("./ChatView.js", () => ({ ChatView: ({ panelTarget }: { panelTarget?: { projectID?: string } }) => <i data-testid="view" data-project={panelTarget?.projectID} /> }));

const PAGE: Route = { name: "page", id: "notes" };
const storage = new Map<string, string>();
let view: ReturnType<typeof mountView> | undefined;

beforeEach(() => {
  storage.clear();
  vi.stubGlobal("localStorage", { setItem: storage.set.bind(storage), getItem: storage.get.bind(storage) });
  vi.stubGlobal("innerWidth", 1280);
});
afterEach(() => { view?.close(); view = undefined; setChatPanelOpen(false); vi.unstubAllGlobals(); });

/** Wie in App.tsx: erst der Platzhalter, mit `arrive` das ChatDock. */
function start(route: Route = PAGE) {
  const state = { chats: [], agents: { runs: [] } };
  const client = { subscribe: () => () => undefined, getState: () => state } as unknown as StoreClient;
  const navigate = vi.fn(), leaveArea = vi.fn();
  const history = { route, navigate, leaveArea } as unknown as History;
  let there = false;
  function Arrived(props: ComponentProps<typeof ChatDock>) {
    useEffect(() => { there = true; }, []);
    return <ChatDock {...props} />;
  }
  let load = (_: { default: typeof ChatDock }) => {};
  const Late = lazy(() => new Promise<{ default: typeof ChatDock }>((resolve) => { load = resolve; }));
  const draw = (ai: boolean) => ai ? <Suspense fallback={<ChatDockLoading history={history} route={route} />}><Late client={client} history={history} route={route} /></Suspense> : null;
  const mounted = view = mountView(draw(true));
  return {
    navigate, leaveArea,
    ai: (on: boolean) => mounted.render(draw(on)),
    /** Gibt zurück, ob die Taste verbraucht wurde. */
    press: (init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key: "j", metaKey: true, bubbles: true, cancelable: true, ...init });
      flushSync(() => document.body.dispatchEvent(e));
      return e.defaultPrevented;
    },
    arrive: async () => {
      load({ default: Arrived });
      // React zeigt Nachgeladenes frühestens 300 ms nach dem Platzhalter.
      await vi.waitFor(() => expect(there).toBe(true));
    },
    dock: () => mounted.host.querySelector('[data-testid="chat-dock"]'),
  };
}

it.each([{ metaKey: true }, { metaKey: false, ctrlKey: true }])("opens the panel for a shortcut pressed while the chat code loads (%j)", async (keys) => {
  const app = start();
  expect(app.press(keys)).toBe(true);
  expect(isChatPanelOpen()).toBe(true);
  await app.arrive();
  expect(app.dock()).toBeTruthy();
  expect(isChatPanelOpen()).toBe(true);
  app.press(keys);
  expect(app.dock()).toBeNull();
});

it("opens the panel for the top bar button and keeps the requested project", async () => {
  const app = start();
  toggleChatPanel();
  toggleChatPanel();
  openChatPanel(false, "portfolio");
  await app.arrive();
  await vi.waitFor(() => expect(app.dock()?.querySelector("[data-testid=view]")?.getAttribute("data-project")).toBe("portfolio"));
});

it("cancels two presses and counts a held key once", async () => {
  const app = start();
  app.press();
  app.press();
  expect(isChatPanelOpen()).toBe(false);
  app.press();
  expect(app.press({ repeat: true })).toBe(true);
  app.press();
  await app.arrive();
  expect(app.dock()).toBeNull();
});

it("opens rather than closes when the last session left the panel open", async () => {
  storage.set("based.chatOpen", "1");
  const app = start();
  app.press();
  await app.arrive();
  expect(app.dock()).toBeTruthy();
});

it("ignores input method keys, handled keys, Alt and Shift", async () => {
  const app = start();
  expect(app.press({ isComposing: true })).toBe(false);
  expect(app.press({ altKey: true })).toBe(false);
  expect(app.press({ shiftKey: true })).toBe(false);
  const taken = (e: Event) => e.preventDefault();
  document.body.addEventListener("keydown", taken);
  app.press();
  document.body.removeEventListener("keydown", taken);
  await app.arrive();
  expect(app.dock()).toBeNull();
});

it("leaves the full chat view and opens no panel over it", async () => {
  const app = start({ name: "chat", id: "recent" });
  app.press();
  expect(app.leaveArea).toHaveBeenCalledExactlyOnceWith("chat");
  await app.arrive();
  expect(storage.get("based.chatOpen")).not.toBe("1");
});

it.each([{ main: false, id: "recent" }, { main: true, id: "main" }])("opens the chat area on a phone ($id)", async ({ main, id }) => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_LAYOUT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
  setMainInPanel(main);
  const app = start();
  app.press();
  await app.arrive();
  expect(app.navigate.mock.calls.map(([to]) => to as Route)).toEqual([{ name: "chat", id }]);
  expect(app.dock()).toBeNull();
  expect(isChatPanelOpen()).toBe(false);
});

it("forgets the request when AI is turned off before the chat arrives", async () => {
  const app = start();
  app.press();
  app.ai(false);
  await vi.waitFor(() => expect(isChatPanelOpen()).toBe(false));
  expect(app.press()).toBe(false);
  app.ai(true);
  await app.arrive();
  expect(app.dock()).toBeNull();
});
