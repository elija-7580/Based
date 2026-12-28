// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Y vor dem Ende der Prüfung ist keine Antwort und sperrt auch das nächste Y nicht: Sobald Allow frei ist, gilt es.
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
