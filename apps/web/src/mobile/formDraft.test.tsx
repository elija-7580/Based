// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNativeForm, type NativeForm, type NativeFormHandlers, type NativeItem } from "./nativeForm.js";

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
let root: Root, sent: NativeForm | null | undefined;
const send = (name: string, ...values: unknown[]) => shell.basedScreens.act("form", name, ...values);
const stored = () => Object.keys(sessionStorage).filter((k) => k.includes("form:"));

/** Ein Formular wie das für Termine: „Every“ gibt es erst, wenn sich etwas wiederholt. */
function Event({ title = "New event", id = "event", first = "", start = "2026-12-28", secret, more, onSave = () => undefined }: { title?: string; id?: string; first?: string; start?: string; secret?: boolean; more?: Partial<NativeFormHandlers>; onSave?: () => void }) {
  const [open, setOpen] = useState(true), [v, setV] = useState<Record<string, string>>({ name: first, place: "", start, repeat: "none", every: "1", password: "" });
  const items: NativeItem[] = [
    { kind: "text", id: "name", label: "Title", value: v["name"]! }, { kind: "text", id: "place", label: "Location", value: v["place"]! }, { kind: "date", id: "start", label: "Starts", value: v["start"]! },
    { kind: "pick", id: "repeat", label: "Repeat", value: v["repeat"]!, choices: [{ id: "none", label: "Never" }, { id: "week", label: "Weekly" }] },
    ...(v["repeat"] === "none" ? [] : [{ kind: "text" as const, id: "every", label: "Every", value: v["every"]! }]),
    ...(secret ? [{ kind: "text" as const, id: "password", label: "Password", keys: "secret" as const, value: "" }] : []),
  ];
  useNativeForm(open ? { id, title, save: { label: "Save" }, sections: [{ id: "all", items }] } : undefined, {
    set: (key, value) => setV((now) => ({ ...now, [key]: String(value) })), close: () => setOpen(false), save: () => { onSave(); setOpen(false); }, ...more,
  });
  return null;
}
const show = (at: React.ReactNode) => flushSync(() => root.render(at));
const value = (id: string) => sent?.sections.flatMap((s) => s.items).filter((x) => x.id === id).map((x) => ("value" in x ? x.value : undefined))[0];
/** iOS beendet die App: Niemand schließt etwas, das Fenster ist einfach weg. Beim Start holt `takeDrafts` alles in den Tab zurück (draftsOnDevice.test.ts). */
const killed = () => {
  const lay = { ...sessionStorage };
  root.unmount();
  sessionStorage.clear();
  for (const [k, v] of Object.entries(lay)) sessionStorage.setItem(k, v as string);
  sent = undefined;
  root = createRoot(document.createElement("div"));
};

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); localStorage.setItem("based.device", JSON.stringify("one")); location.hash = "calendar";
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeForm | null }) => { if (m.part === "form") sent = m.model; return Promise.resolve(); } } } };
  sent = undefined;
  root = createRoot(document.createElement("div"));
});
afterEach(() => { root.unmount(); });
const shown = () => vi.waitFor(() => expect(sent).toBeTruthy());

it("bringt nach dem Ende der App zurück, was die Hand geschrieben hat, auch was davon abhängt (F162)", async () => {
  show(<Event />);
  await shown();
  send("set", "name", "Flat viewing"); send("set", "place", "Mill Street 4"); send("set", "repeat", "week"); send("set", "every", "2");
  killed();
  // Der Vorschlag für den Beginn ist jetzt ein anderer. Den hat niemand gewählt, also gilt der neue.
  show(<Event start="2026-12-30" />);
  await vi.waitFor(() => expect(["name", "place", "repeat", "every", "start"].map(value)).toEqual(["Flat viewing", "Mill Street 4", "week", "2", "2026-12-30"]));
  // Und noch einmal, ohne dass dazwischen jemand schrieb.
  killed();
  show(<Event />);
  await vi.waitFor(() => expect(["name", "every"].map(value)).toEqual(["Flat viewing", "2"]));
});

it("nach dem Speichern und nach „Cancel“ bleibt nichts liegen", async () => {
  for (const end of ["save", "close"]) {
    show(<Event key={end} />);
    await shown();
    send("set", "name", "Lunch");
    expect(stored()).toHaveLength(1);
    send(end);
    await vi.waitFor(() => expect(sent).toBeNull());
    expect(stored()).toEqual([]);
    killed();
  }
  show(<Event />);
  await shown();
  await new Promise((done) => setTimeout(done, 30));
  expect(value("name")).toBe("");
});

it("schreibt nicht über etwas, das inzwischen anders heißt, und nicht in ein anderes Ding", async () => {
  show(<Event title="Edit event" id="e1" first="Lunch" />);
  await shown();
  send("set", "name", "Lunch with Ada"); send("set", "place", "Canteen");
  killed();
  show(<Event title="Edit event" id="e2" first="Lunch" />);
  await shown();
  await new Promise((done) => setTimeout(done, 30));
  expect(value("name")).toBe("Lunch");
  killed();
  show(<Event title="Edit event" id="e1" first="Dinner" />);
  await shown();
  await new Promise((done) => setTimeout(done, 30));
  expect(["name", "place"].map(value)).toEqual(["Dinner", ""]);
});

it("ein Formular mit Passwort und eines, das selbst sichert, merkt sich das Gerät nicht", async () => {
  show(<Event secret />);
  await shown();
  send("set", "name", "me@example.com"); send("set", "password", "geheim");
  expect(stored()).toEqual([]);
  show(<Event key="own" more={{ keeps: true }} />);
  await shown();
  send("set", "name", "Note");
  expect(stored()).toEqual([]);
});

it("ohne Gerät (Gäste) bleibt nichts liegen", async () => {
  localStorage.clear();
  show(<Event />);
  await shown();
  send("set", "name", "Lunch");
  expect({ ...localStorage }).toEqual({});
});
