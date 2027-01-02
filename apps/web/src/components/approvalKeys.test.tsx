// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Y vor dem Ende der Prüfung ist keine Antwort und sperrt auch das nächste Y nicht: Sobald Allow frei ist, gilt es.
// Und Y gilt nie etwas, dessen Einzelheiten man noch nicht gesehen hat.
import { BasedApproval } from "@based/ui/astryx";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30, x: 10, y: 10, toJSON: () => ({}) });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

it("ein Y während der Prüfung zählt nicht, das nächste gibt sofort frei", async () => {
  const onAnswer = vi.fn(), el = document.body.appendChild(document.createElement("div")), root = createRoot(el);
  const draw = (checked: boolean) => act(async () => root.render(<BasedApproval text="Based wants to create a page." always={false} checked={checked} onAnswer={onAnswer} />));
  const y = () => act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true, cancelable: true })); });
  await draw(false);
  await act(async () => { vi.advanceTimersByTime(5000); });
  await draw(true);
  await y();
  expect(onAnswer).not.toHaveBeenCalled();
  await act(async () => { vi.advanceTimersByTime(500); });
  await y();
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith("allow");
  await act(async () => root.unmount());
});

it("steht Deny da, gilt D sofort, nicht erst nach dem Zeichnen (WebKit, 28.12.2026)", async () => {
  const onAnswer = vi.fn(), el = document.body.appendChild(document.createElement("div")), root = createRoot(el);
  // Läuft nach dem Einhängen, aber vor den Effekten, die erst nach dem Zeichnen kommen: so früh kam die Taste in WebKit.
  const Home = () => {
    useLayoutEffect(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true, cancelable: true })); }, []);
    return <BasedApproval text="Based wants to create a page." always={false} onAnswer={onAnswer} />;
  };
  await act(async () => { vi.advanceTimersByTime(20_000); });
  await act(async () => root.render(<Home />));
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith("deny");
  await act(async () => root.unmount());
});

/** Alles im Bild, außer den Knöpfen: Die liegen unter der Kante. */
const buttonsBelow = () => vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
  const top = this.classList.contains("based-approval-actions") ? innerHeight + 100 : 10;
  return { left: 10, top, right: 110, bottom: top + 30, width: 100, height: 30, x: 10, y: top, toJSON: () => ({}) };
});
const press = (key: string) => act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

it("mit Einzelheiten gelten Y und D erst, wenn die Knöpfe darunter zu sehen sind", async () => {
  buttonsBelow();
  const plain = vi.fn(), detailed = vi.fn(), el = document.body.appendChild(document.createElement("div")), root = createRoot(el);
  await act(async () => { vi.advanceTimersByTime(40_000); });
  await act(async () => root.render(<BasedApproval text="Based wants to run command." always={false} details={<pre>rm -rf build</pre>} onAnswer={detailed} />));
  await press("y");
  await press("d");
  expect(detailed).not.toHaveBeenCalled();
  expect(el.querySelector("[data-keys]")).toBeNull();
  // Ohne Einzelheiten sagt der Satz alles: Dann reicht er.
  await act(async () => root.render(<BasedApproval key="plain" text="Based wants to open a page." always={false} onAnswer={plain} />));
  await press("y");
  expect(plain).toHaveBeenCalledExactlyOnceWith("allow");
  await act(async () => root.unmount());
});

it("kommen Einzelheiten nach, behält die erste Freigabe die Tasten", async () => {
  const first = vi.fn(), second = vi.fn(), el = document.body.appendChild(document.createElement("div")), root = createRoot(el);
  const draw = (details?: string) => act(async () => root.render(<>
    <BasedApproval key="1" text="Based wants to send a mail." always={false} details={details} onAnswer={first} />
    <BasedApproval key="2" text="Based wants to delete a page." always={false} onAnswer={second} />
  </>));
  await act(async () => { vi.advanceTimersByTime(60_000); });
  await draw();
  await draw("To: mara@example.com");
  await press("y");
  expect(first).toHaveBeenCalledExactlyOnceWith("allow");
  expect(second).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
