// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { fakeDrafts } from "../shell/draftsOnDevice.fake.js";
import { useNativeDraft } from "./nativeDraft.js";

vi.mock("../components/ObjectPicker.js", () => ({ OBJECT_ICON: {}, useObjectHits: () => ({ hits: [] }) }));
const rows = { row: (x: unknown) => x } as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root, field: ReturnType<typeof useNativeDraft>;
const Field = () => { field = useNativeDraft({} as StoreClient, "test"); return null; };
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); localStorage.setItem("based.device", JSON.stringify("one")); root = createRoot(document.createElement("div")); act(() => root.render(createElement(Field))); });
afterEach(() => { act(() => root.unmount()); });

it("sagt beim Leeren, was im Feld stand: Was danach getippt wurde, erkennt die Hülle daran", () => {
  act(() => { field.type("Hello", 5); });
  act(() => { field.put(""); });
  expect(field.given).toEqual({ text: "", rev: 1, over: ["Hello"] });
  // Zweimal hintereinander hineingelegt: In der Hülle kann noch das eine oder schon das andere stehen.
  act(() => { field.put("/research "); });
  expect(field.given).toEqual({ text: "/research ", rev: 2, over: ["Hello", ""] });
  act(() => { field.type("/research CRM", 13); });
  act(() => { field.put(""); });
  expect(field.given).toEqual({ text: "", rev: 3, over: ["/research CRM"] });
});

it("erkennt einen Tipp aus einem Feld, das noch zeigt, was schon gesendet ist", () => {
  act(() => { field.type("Hello"); });
  expect(field.stale(0)).toBe(false);
  act(() => { field.put(""); });
  expect(field.stale(0)).toBe(true);
  expect(field.stale(1)).toBe(false);
  expect(field.stale(undefined)).toBe(false);
});

it("schlägt nach einer fertigen Erwähnung für einen Namen, der gleich beginnt, wieder vor", () => {
  act(() => { field.put("[Ada](based://page/ada) "); });
  const start = field.shown;
  expect(start).toContain("@Ada");
  act(() => { field.type(start, 4); });
  expect(field.mentions(rows)).toBeUndefined();
  act(() => { field.type(start + "and @Adam", start.length + 9); });
  expect(field.mentions(rows)).toEqual([]);
});

it("behält einen Entwurf über das Ende der App, und nach dem Senden bleibt nichts liegen (F111)", async () => {
  const app = fakeDrafts();
  await app.restart();
  const restart = async () => { act(() => root.unmount()); await app.restart(); root = createRoot(document.createElement("div")); act(() => root.render(createElement(Field))); };
  act(() => { field.type("Tomorrow at 2", 13); });
  await restart();
  expect(field.given).toEqual({ text: "Tomorrow at 2", rev: 0 });
  act(() => { field.put(""); });
  await restart();
  expect(field.text).toBe("");
});
