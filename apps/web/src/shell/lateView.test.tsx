// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { viewAction } from "./lateView.js";
import { lazyView } from "./lazyView.js";
import { backgroundPart, part, sidePart } from "./part.js";
import { ViewBoundary } from "./ViewBoundary.js";

const Hello = ({ name }: { name: string }) => <p>Hello {name}</p>;
// React zeigt den nächsten Ladezustand bis zu 300 ms später: Eine Schleife fällt erst danach auf.
const settled = () => new Promise((r) => setTimeout(r, 700));
/** So oft lädt ein gezeichneter Teil höchstens, bis jemand etwas tut. */
const TRIES = 2;

for (const [kind, make] of [["lazyView", lazyView], ["part", part]] as const) {
  function setup() {
    let broken = true;
    // Der Deckel hält eine Schleife im Test an, statt ihn hängen zu lassen.
    const load = vi.fn(async () => {
      if (load.mock.calls.length > 50) return new Promise<typeof Hello>(() => undefined);
      await new Promise((r) => setTimeout(r, 0));
      if (broken) throw new Error("offline");
      return Hello;
    });
    const host = document.createElement("main");
    const root = createRoot(host);
    return { View: make(load), load, host, root, heal: () => { broken = false; } };
  }

  test(`${kind}: dauerhaft gescheitert steht die Fehlerseite, und erst „Reload this view“ lädt neu`, async () => {
    const { View, load, host, root, heal } = setup();
    root.render(<Suspense fallback="wait"><ViewBoundary area="Test"><View name="a" /></ViewBoundary></Suspense>);
    await vi.waitFor(() => expect(host.textContent).toContain("Something went wrong"));
    await settled();
    expect(load).toHaveBeenCalledTimes(TRIES);
    const reload = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Reload this view")!.click();
    reload();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2 * TRIES));
    await vi.waitFor(() => expect(host.textContent).toContain("Something went wrong"));
    await settled();
    expect(load).toHaveBeenCalledTimes(2 * TRIES);
    heal();
    reload();
    await vi.waitFor(() => expect(host.textContent).toBe("Hello a"));
    expect(load).toHaveBeenCalledTimes(2 * TRIES + 1);
    root.unmount();
  });

  test(`${kind}: ein einzelner Abbruch heilt beim Zeichnen von selbst`, async () => {
    const { View, load, host, root, heal } = setup();
    load.mockImplementationOnce(async () => { heal(); throw new Error("reset"); });
    root.render(<Suspense fallback="wait"><ViewBoundary area="Test"><View name="a" /></ViewBoundary></Suspense>);
    await vi.waitFor(() => expect(host.textContent).toBe("Hello a"));
    expect(load).toHaveBeenCalledTimes(2);
    root.unmount();
  });

  test(`${kind}: erneutes Öffnen lädt neu, auch wenn der Fehler erst nach dem Weggehen kam`, async () => {
    const { View, load, host, root, heal } = setup();
    const show = (route: string) => root.render(
      <ViewBoundary area="Test" reset={route}><Suspense fallback="wait">{route === "view" ? <View name="a" /> : <i>{route}</i>}</Suspense></ViewBoundary>);
    show("view");
    await vi.waitFor(() => expect(host.textContent).toBe("wait"));
    show("other");
    await settled();
    expect(host.textContent).toBe("other");
    heal();
    show("view");
    await vi.waitFor(() => expect(host.textContent).toBe("Hello a"));
    expect(load.mock.calls.length).toBeLessThanOrEqual(TRIES + 1);
    root.unmount();
  });
}

test("ein Dialog, der beim Laden oder mit Fehlerseite geschlossen wurde, lädt beim nächsten Öffnen neu", async () => {
  let broken = true;
  const load = vi.fn(async () => { await new Promise((r) => setTimeout(r, 0)); if (broken) throw new Error("offline"); return Hello; });
  const Dialog = sidePart("Test", load);
  const host = document.createElement("main");
  const root = createRoot(host);
  const show = (open: boolean) => root.render(<b>{open ? <Dialog name="a" /> : "closed"}</b>);
  show(true);
  await vi.waitFor(() => expect(load).toHaveBeenCalled());
  show(false);
  await settled();
  show(true);
  await vi.waitFor(() => expect(host.textContent).toContain("Something went wrong"));
  await settled();
  expect(load).toHaveBeenCalledTimes(2 * TRIES);
  show(false);
  await settled();
  broken = false;
  show(true);
  await vi.waitFor(() => expect(host.textContent).toBe("Hello a"));
  expect(load).toHaveBeenCalledTimes(2 * TRIES + 1);
  root.unmount();
});

test("backgroundPart: ohne sein Zutun gescheitert bleibt er still und lädt bei der nächsten Handlung neu", async () => {
  let broken = true;
  const load = vi.fn(async () => { if (broken) throw new Error("offline"); return Hello; });
  const Quiet = backgroundPart("Quiet", load);
  const host = document.createElement("main");
  const root = createRoot(host);
  root.render(<Quiet name="a" />);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(TRIES));
  await settled();
  expect(load).toHaveBeenCalledTimes(TRIES);
  expect(host.textContent).toBe("");
  viewAction();
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2 * TRIES));
  await settled();
  expect(load).toHaveBeenCalledTimes(2 * TRIES);
  expect(host.textContent).toBe("");
  broken = false;
  viewAction();
  await vi.waitFor(() => expect(host.textContent).toBe("Hello a"));
  root.unmount();
});
