// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FIRST_RETRY_MS } from "../shell/backgroundRetry.js";
import type { StoreClient } from "../worker/client.js";

const body = vi.hoisted(() => ({ broken: false, tries: 0, written: undefined as { pageOnly: boolean } | undefined }));
vi.mock("./RunRowBody.js", async (original) => {
  const real = await original<typeof import("./RunRowBody.js")>();
  return { get RunPages() { body.tries += 1; if (body.broken) throw new Error("offline"); return real.RunPages; } };
});
vi.mock("../home/RunWritten.js", () => ({
  useRunWritten: () => body.written,
  RunWrittenPages: () => <b>Written pages</b>,
}));
const { connectRunRow, RunBody } = await import("./RunRowSlot.js");

const built = vi.fn();
function Editor() {
  useEffect(() => { built(); }, []);
  return <textarea aria-label="Text" />;
}
const settled = () => new Promise((r) => setTimeout(r, 700));
let root: Root, host: HTMLElement;
const draw = (children: ReactNode) => root.render(<RunBody rowID="row" readOnly={false} onOpenPage={() => undefined}>{children}</RunBody>);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
  built.mockClear();
  body.broken = false; body.tries = 0; body.written = { pageOnly: false };
  connectRunRow({ agents: async () => "run" } as unknown as StoreClient);
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(() => { root.unmount(); host.remove(); vi.useRealTimers(); });

test("fehlt der Kopf des Laufs, baut kein stiller Versuch den Editor neu auf, auch nicht, wenn der Kopf kommt", async () => {
  body.broken = true;
  draw(<Editor />);
  await vi.waitFor(() => expect(host.querySelector("textarea")).toBeTruthy());
  const field = host.querySelector("textarea")!;
  field.focus();
  field.value = "typed";
  for (let round = 0; round < 2; round += 1) {
    const before = body.tries;
    await settled();
    await vi.advanceTimersByTimeAsync(4 * FIRST_RETRY_MS);
    await vi.waitFor(() => expect(body.tries).toBeGreaterThan(before));
  }
  await settled();
  expect(host.querySelector("textarea")).toBe(field);
  // Sagt der Text nicht mehr als „Seite angelegt“, entfällt er sonst. Steht er schon da, bleibt er.
  body.written = { pageOnly: true };
  body.broken = false;
  await vi.advanceTimersByTimeAsync(8 * FIRST_RETRY_MS);
  await vi.waitFor(() => expect(host.textContent).toContain("Written pages"));
  expect(host.querySelector("textarea")).toBe(field);
  expect(document.activeElement).toBe(field);
  expect(built).toHaveBeenCalledTimes(1);
});

test("der Text folgt auf den Kopf und entfällt, wenn er nur „Seite angelegt“ sagt", async () => {
  draw(<Editor />);
  await vi.waitFor(() => expect(host.textContent).toContain("Written pages"));
  expect(host.firstElementChild?.tagName).toBe("B");
  expect(host.querySelector("textarea")).toBeTruthy();
  body.written = { pageOnly: true };
  draw(<Editor />);
  await vi.waitFor(() => expect(host.querySelector("textarea")).toBeNull());
  expect(built).toHaveBeenCalledTimes(1);
});

test("solange unbekannt ist, was der Lauf angelegt hat, steht kein Text da", async () => {
  body.written = undefined;
  draw(<Editor />);
  await settled();
  expect(built).not.toHaveBeenCalled();
});
