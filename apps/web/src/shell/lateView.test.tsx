// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { FIRST_RETRY_MS } from "./backgroundRetry.js";
import { lazyView } from "./lazyView.js";
import { ATTEMPT_MS, TRIES } from "./loadLimits.js";
import { backgroundPart, part, sidePart } from "./part.js";
import { ViewBoundary } from "./ViewBoundary.js";

const Hello = ({ name }: { name: string }) => <p>Hello {name}</p>;
// React zeigt den nächsten Ladezustand bis zu 300 ms später: Eine Schleife fällt erst danach auf.
const settled = () => new Promise((r) => setTimeout(r, 700));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
// Reacts eigene Uhr (performance) läuft echt weiter, sonst hält es den nächsten Ladezustand für weit in der Zukunft.
const fakeTime = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
/** Länger als UNSEEN_MS in lateView.tsx: Der Fehler, den niemand sah, zählt nicht mehr. */
const unseen = () => new Promise((r) => setTimeout(r, 1200));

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
  await unseen();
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

test("scheitert ein Teil an einer Stelle, lädt ihn eine zweite beim Öffnen selbst", async () => {
  let broken = true;
  const load = vi.fn(async () => { if (broken) throw new Error("offline"); return Hello; });
  const Shared = part(load);
  const host = document.createElement("main");
  const root = createRoot(host);
  const place = (name: string) => <ViewBoundary area={name}><Suspense fallback="wait"><Shared name={name} /></Suspense></ViewBoundary>;
  root.render(<>{place("a")}</>);
  await vi.waitFor(() => expect(host.textContent).toContain("Something went wrong"));
  broken = false;
  root.render(<>{place("a")}{place("b")}</>);
  await vi.waitFor(() => expect(host.textContent).toContain("Hello b"));
  expect(load).toHaveBeenCalledTimes(TRIES + 1);
  root.unmount();
});

test("antwortet niemand, kommt nach zwei Zeitgrenzen die Fehlerseite, und eine späte Antwort gilt noch", async () => {
  fakeTime();
  const answers: ((c: typeof Hello) => void)[] = [];
  const load = vi.fn(() => new Promise<typeof Hello>((resolve) => { answers.push(resolve); }));
  const View = part(load);
  const host = document.createElement("main");
  const root = createRoot(host);
  root.render(<ViewBoundary area="Test"><Suspense fallback="wait"><View name="a" /></Suspense></ViewBoundary>);
  await vi.waitFor(() => expect(host.textContent).toBe("wait"));
  await vi.advanceTimersByTimeAsync(ATTEMPT_MS * 0.9);
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(ATTEMPT_MS * 1.1);
  await vi.waitFor(() => expect(host.textContent).toContain("Something went wrong"));
  expect(load).toHaveBeenCalledTimes(TRIES);
  answers[0]!(Hello);
  await vi.advanceTimersByTimeAsync(0);
  [...host.querySelectorAll("button")].find((b) => b.textContent === "Reload this view")!.click();
  await vi.waitFor(() => expect(host.textContent).toBe("Hello a"));
  expect(load).toHaveBeenCalledTimes(TRIES);
  root.unmount();
});

test("ohne Netz nennt die Fehlerseite das als Ursache, bei einem Absturz nicht", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const Lost = part<{ name: string }>(async () => { throw new Error("offline"); });
  const Crash = ({ name }: { name: string }): React.JSX.Element => { throw new Error(name); };
  const host = document.createElement("main");
  const root = createRoot(host);
  root.render(<ViewBoundary area="Test"><Suspense fallback="wait"><Lost name="a" /></Suspense></ViewBoundary>);
  await vi.waitFor(() => expect(host.textContent).toContain("You’re offline"));
  // Zurück im Netz klingt die Meldung nicht schlimmer als vorher.
  online.mockReturnValue(true);
  window.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(host.textContent).toContain("You’re back online"));
  expect(host.textContent).not.toContain("Something went wrong");
  root.render(<ViewBoundary key="crash" area="Test"><Crash name="a" /></ViewBoundary>);
  await vi.waitFor(() => expect(host.textContent).toContain("Something went wrong"));
  root.unmount();
});

test("backgroundPart: gescheitert bleibt er still und kommt ohne Handlung wieder", async () => {
  fakeTime();
  let broken = true;
  const load = vi.fn(async () => { if (broken) throw new Error("offline"); return Hello; });
  const Quiet = backgroundPart("Quiet", load);
  const host = document.createElement("main");
  const root = createRoot(host);
  root.render(<Quiet name="a" />);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(TRIES));
  await settled();
  await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS + 1000);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2 * TRIES));
  expect(host.textContent).toBe("");
  // Immer noch ohne Netz: Er gibt nicht auf, und je Runde bleibt es bei einem Anlauf (Takt: backgroundRetry.test.ts).
  for (let round = 3; round <= 4; round += 1) {
    await settled();
    await vi.advanceTimersByTimeAsync(20_000);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(round * TRIES));
    expect(host.textContent).toBe("");
  }
  await settled();
  broken = false;
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(30_000);
  await vi.waitFor(() => expect(host.textContent).toBe("Hello a"));
  root.unmount();
});

test("backgroundPart: stürzt er beim Zeichnen ab, startet er nur wenige Male neu", async () => {
  fakeTime();
  const drawn = vi.fn();
  const Crash = (_: { name: string }): React.JSX.Element => { drawn(); throw new Error("bug"); };
  const Quiet = backgroundPart("Quiet", async () => Crash);
  const host = document.createElement("main");
  const root = createRoot(host);
  root.render(<Quiet name="a" />);
  await vi.waitFor(() => expect(drawn).toHaveBeenCalled());
  await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
  const after = drawn.mock.calls.length;
  await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(drawn).toHaveBeenCalledTimes(after);
  // React zeichnet einen Absturz zweimal, bevor die Grenze ihn nimmt.
  expect(after).toBeLessThanOrEqual(2 * 4);
  root.unmount();
});
