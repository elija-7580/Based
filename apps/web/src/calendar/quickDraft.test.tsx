// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Quick entry: der Satz übersteht das Suchen, und ein Fehler nach dem Schließen geht nicht unter (Astra E6-021).
import { afterEach, expect, it, vi } from "vitest";
import { LOCAL_CALENDAR } from "@based/brain/calendar";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { QuickEntry, useQuickDraft } from "./QuickEntryLine.js";

let refuse: (e: Error) => void = () => {};
const client = { command: () => new Promise((_, r) => { refuse = r; }), showNotice() {}, getState: () => ({}), subscribe: () => () => {} } as unknown as StoreClient;
const failed = vi.fn(), closed = vi.fn();
const now = new Date(2026, 11, 22, 10, 30).getTime();
function Probe({ open }: { open: boolean }) {
  const held = useQuickDraft();
  return open ? <QuickEntry client={client} held={held} onFailed={failed} calendars={[LOCAL_CALENDAR]} preferred={undefined} now={now} day={undefined}
    onJump={() => {}} onCreated={() => {}} onTask={() => {}} onClose={closed} /> : null;
}
let view: ReturnType<typeof mountView> | undefined;
afterEach(() => { view?.close(); view = undefined; failed.mockClear(); });

it("bleibt über das Schließen durch die Suche stehen, Esc verwirft ihn; ein Ende am Folgetag nennt den Tag", () => {
  view = mountView(<Probe open />);
  view.type("Quick entry", "Party tomorrow 23:00 [2h]");
  expect(document.querySelector('[data-testid="calendar-quick-preview"]')?.textContent).toContain("23:00 – Thu, Dec 24, 2026 · 01:00");
  view.render(<Probe open={false} />);
  view.render(<Probe open />);
  expect(view.field("Quick entry").value).toBe("Party tomorrow 23:00 [2h]");
  view.key(view.field("Quick entry"), { key: "Escape" });
  expect(closed).toHaveBeenCalled();
  view.render(<Probe open={false} />);
  view.render(<Probe open />);
  expect(view.field("Quick entry").value).toBe("");
});

it("scheitert das Anlegen, während die Zeile zu ist, kommt ein Hinweis, und der Satz ist noch da", async () => {
  view = mountView(<Probe open />);
  view.type("Quick entry", "Party tomorrow 23:00");
  view.press(/^Add/);
  view.render(<Probe open={false} />);
  refuse(new Error("No space left."));
  await vi.waitFor(() => expect(failed).toHaveBeenCalledWith("“Party tomorrow 23:00” was not added. No space left."));
  view.render(<Probe open />);
  expect(view.field("Quick entry").value).toBe("Party tomorrow 23:00");
});
