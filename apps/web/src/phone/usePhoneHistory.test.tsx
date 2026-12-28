// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useSlices } from "@based/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { History, Route } from "../shell/router.js";
import { usePhoneHistory } from "./usePhoneHistory.js";

it("zurück auf eine lange Seite: die alte Stelle steht nach dem nächsten Bild, nicht erst, wenn alles gezeichnet ist", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  const long: Route = { name: "page", id: "long" }, other: Route = { name: "home" };
  let route: Route = long, told = () => undefined as void;
  const history = { get route() { return route; }, subscribe: (f: () => void) => { told = f; return () => undefined; } } as unknown as History;
  const Lines = () => { const drawn = useSlices(1000, { list: "long" }); return Array.from({ length: Math.min(1000, drawn) }, (_, i) => <p key={i} />); };
  function Phone({ at }: { at: Route }) {
    usePhoneHistory(history, at);
    return <div className="shell" data-phone=""><div className="main"><div className="panel">{at === long ? <Lines /> : null}</div></div></div>;
  }
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  await act(async () => root.render(<Phone at={long} />));
  // Zehn Pixel je Zeile, ein Fenster von 500: weiter als das Gezeichnete lässt sich nicht rollen.
  const panel = host.querySelector<HTMLElement>(".panel")!;
  let top = 7000;
  Object.defineProperty(panel, "scrollTop", { get: () => top, set: (v: number) => { top = Math.min(v, Math.max(0, panel.children.length * 10 - 500)); } });
  const go = async (to: Route) => { route = to; told(); await act(async () => root.render(<Phone at={to} />)); };
  try {
    await go(other);
    top = 0;
    await go(long);
    expect(top).toBeLessThan(7000);
    await act(async () => { for (const f of frames.splice(0)) f(0); });
    expect(top).toBe(7000);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
