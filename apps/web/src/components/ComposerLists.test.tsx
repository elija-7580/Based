// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Die kleinen Listen am Eingabefeld („@“ und „/“) nehmen keinen Text weg, senden nichts Halbes und holen keinen Fokus zurück.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";
import { Composer } from "./Composer.js";

let view: ReturnType<typeof mountView>, find: (q: string) => Promise<unknown[]>, sent: string[], answer: (ok: boolean) => void, ran: number;
const client = { findPages: (q: string) => find(q) } as unknown as StoreClient;
const commands = [{ id: "new-task", title: "New task", icon: "tasks" as const, run: () => { ran++; } }];
const field = () => document.querySelector<HTMLTextAreaElement>("textarea.composer-input")!;
const list = () => document.querySelector("[data-testid=mention-list], [data-testid=compose-commands]");
const write = (value: string) => flushSync(() => {
  const el = field();
  el.focus();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
  el.setSelectionRange(value.length, value.length);
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value.slice(-1), inputType: "insertText" }));
});
const mention = () => flushSync(() => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === "Mention")!.click());
const settle = () => new Promise((r) => setTimeout(r, 180));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  sent = []; ran = 0; find = async () => [{ id: "p1", title: "Plan", kind: "page" }];
  view = mountView(<><Composer draftKey="lists" showDetails={false} client={client} commands={commands}
    onSubmit={(t) => { sent.push(t); return new Promise<boolean>((r) => { answer = r; }); }} /><input id="other" /></>);
});
afterEach(() => { view.close(); vi.unstubAllGlobals(); sessionStorage.clear(); });

it("„Mention“ mit markiertem Text: Abbrechen stellt Text und Auswahl wieder her, eine Wahl ersetzt sie", async () => {
  for (const [from, to] of [[6, 10], [0, 16]] as const) {
    write("Sende Plan heute");
    field().setSelectionRange(from, to);
    mention();
    expect(list()).not.toBeNull();
    view.key(field(), { key: "Escape" });
    expect(field().value).toBe("Sende Plan heute");
    expect([field().selectionStart, field().selectionEnd]).toEqual([from, to]);
  }
  field().setSelectionRange(6, 10);
  mention();
  flushSync(() => document.querySelector<HTMLInputElement>("#other")!.focus());
  expect(field().value).toBe("Sende Plan heute");
  field().focus();
  field().setSelectionRange(6, 10);
  mention();
  write("Sende Plan @Pl heute".slice(0, 14));
  await settle();
  view.key(field(), { key: "Enter" });
  expect(field().value.trim()).toBe("Sende @Plan");
});

it("Suche gescheitert: Enter sucht noch einmal und sendet nichts Halbes; nach Esc sendet es wieder", async () => {
  find = () => Promise.reject(new Error("down"));
  write("Prüfe @"); write("Prüfe @Plan");
  await settle();
  expect(list()!.textContent).toContain("Couldn’t load");
  expect(list()!.textContent).not.toContain("Nothing found");
  view.key(field(), { key: "Enter" });
  expect(sent).toEqual([]);
  expect(field().value).toBe("Prüfe @Plan");
  await settle();
  find = async () => [{ id: "p1", title: "Plan", kind: "page" }];
  view.key(field(), { key: "Enter" });
  await settle();
  view.key(field(), { key: "Enter" });
  expect(field().value).toContain("Prüfe @Plan");
  expect(sent).toEqual([]);
  expect(list()).toBeNull();
});

it("Rechtsklick und ⇧Tab wählen nichts, Klick und Tab schon", async () => {
  write("/");
  const row = () => list()!.querySelector("[role=option]")!;
  flushSync(() => { row().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 2 })); });
  view.key(field(), { key: "Tab", shiftKey: true });
  expect([ran, field().value]).toEqual([0, "/"]);
  flushSync(() => { row().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); });
  expect([ran, field().value]).toEqual([1, ""]);
  write("@"); write("@Plan");
  await settle();
  flushSync(() => { row().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 2 })); });
  view.key(field(), { key: "Tab", shiftKey: true });
  expect(field().value).toBe("@Plan");
  view.key(field(), { key: "Tab" });
  expect(list()).toBeNull();
});

it("„/“ nach Esc gelöscht und neu getippt öffnet die Befehle wieder", async () => {
  write("/");
  view.key(field(), { key: "Escape" });
  expect(list()).toBeNull();
  write(""); await settle(); write("/"); await settle();
  expect(list()).not.toBeNull();
});

it("Nach dem Senden bleibt der Fokus dort, wo man inzwischen tippt", async () => {
  write("Eins");
  view.key(field(), { key: "Enter" });
  const other = document.querySelector<HTMLInputElement>("#other")!;
  other.focus();
  answer(true);
  await settle();
  expect(field().value).toBe("");
  expect(document.activeElement).toBe(other);
  write("Zwei");
  view.key(field(), { key: "Enter" });
  field().blur();
  answer(true);
  await settle();
  expect(document.activeElement).toBe(field());
});
