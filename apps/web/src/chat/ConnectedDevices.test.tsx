// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const station = vi.hoisted(() => ({ sessions: ["one", "two"], ops: [] as { op: string; session?: string; text?: string }[] }));
vi.mock("./stations.js", () => ({
  connectStations: async () => ({
    devices: [{ id: "mac", name: "MacBook", agents: ["chat"] }],
    act: async (_device: string, _agent: string, action: { op: string }) => {
      station.ops.push(action);
      return { text: JSON.stringify({ platform: "darwin", stopped: false, sessions: station.sessions.map((id) => ({ id, origin: "https://example.org", manual: true })),
        origins: [], folders: [], apps: [], commands: [], vision: false, history: [] }) };
    },
  }),
}));
// Die Bausteine selbst sind in packages/ui geprüft; hier zählt, was die Ansicht ihnen gibt.
vi.mock("@based/ui/astryx", () => ({
  BasedAsk: ({ label, onConfirm }: { label: string; onConfirm: () => void }) => <button onClick={onConfirm}>{label}</button>,
  BasedButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => <button disabled={disabled} onClick={onClick}>{label}</button>,
  BasedDialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <section role="dialog">{children}</section> : null,
  BasedField: ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />,
  BasedPicker: ({ label, options, value, onChange }: { label: string; options: { id: string }[]; value: string; onChange: (v: string) => void }) =>
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.id}>{o.id}</option>)}</select>,
}));

const { ConnectedDevices } = await import("./ConnectedDevices.js");
let root: Root;
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const field = () => document.querySelector<HTMLInputElement>("[aria-label='Private input']")!;
const set = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
  flushSync(() => el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })));
};
const click = (label: string) => flushSync(() => button(label)!.click());

beforeEach(async () => {
  station.sessions = ["one", "two"];
  station.ops = [];
  root = createRoot(document.body.appendChild(document.createElement("main")));
  flushSync(() => root.render(<ConnectedDevices />));
  await vi.waitFor(() => expect(button("Devices")).toBeDefined());
  click("Devices");
  // Eine neu gewählte Sitzung nimmt die Rückfrage zurück; unter Last kommt das erst nach dem ersten Klick.
  await vi.waitFor(() => {
    if (!button("Stop until restart")) click("Stop access");
    expect(button("Stop until restart")).toBeDefined();
  });
  await new Promise((r) => setTimeout(r, 0));
  if (!button("Stop until restart")) click("Stop access");
  set(field(), "private");
  expect(field().value).toBe("private");
});
afterEach(() => { flushSync(() => root.unmount()); document.body.replaceChildren(); });

it("asks again before stopping after another session is chosen, and empties the private input", async () => {
  set(document.querySelector<HTMLSelectElement>("[aria-label='Session']")!, "two");
  await vi.waitFor(() => expect(button("Stop access")).toBeDefined());
  expect(field().value).toBe("");
  expect(station.ops.some((o) => o.op === "stop")).toBe(false);
});

it("does the same when the open session ends by itself, and moves to no other one", async () => {
  station.sessions = ["two"];
  await vi.waitFor(() => expect(document.body.textContent).toContain("This session ended."), { timeout: 3000 });
  await vi.waitFor(() => expect(button("Stop access")).toBeDefined());
  expect(field()).toBeNull();
  set(document.querySelector<HTMLSelectElement>("[aria-label='Session']")!, "two");
  await vi.waitFor(() => expect(field()).not.toBeNull());
  expect(field().value).toBe("");
});
