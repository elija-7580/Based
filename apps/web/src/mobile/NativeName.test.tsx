// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Command } from "../worker/protocol.js";
import type { NativeForm } from "./nativeForm.js";
import { useDatabaseName } from "./NativeName.js";

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
const act = (name: string, ...values: unknown[]) => shell.basedScreens.act("form", name, ...values);
let root: Root, sent: NativeForm | null | undefined, saved: string;
/** Wie der Host (worker/host.ts, `rename`): Ein fremder Name dazwischen lehnt ab. */
const command = vi.fn(async (c: Command) => {
  if (c.op !== "rename") throw new Error(c.op);
  if (c.expectedTitle !== undefined && (saved || "Untitled") !== (c.expectedTitle || "Untitled")) return false;
  saved = c.title;
  return true;
});
const pageInfo = vi.fn(async () => ({ db: { title: saved || "Untitled" } }));
const client = { command, pageInfo } as unknown as Parameters<typeof useDatabaseName>[0]["client"];
let may: boolean, pageID: string, rename: (() => void) | undefined;
function Page() {
  const name = useDatabaseName({ client, pageID, title: saved || "Untitled", may });
  rename = name.rename;
  return name.sheet;
}
const draw = () => flushSync(() => root.render(<Page />));
const open = async (title: string) => { saved = title; draw(); flushSync(() => rename!()); await vi.waitFor(() => expect(sent).toBeTruthy()); };
const field = () => sent!.sections[0]!.items[0] as { value: string; placeholder?: string };

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); localStorage.setItem("based.device", JSON.stringify("one"));
  command.mockClear(); pageInfo.mockClear(); may = true; pageID = "db"; sent = undefined;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeForm | null }) => { if (m.part === "form") sent = m.model; return Promise.resolve(); } } } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { root.unmount(); delete shell.basedShell; delete shell.webkit; });

it("überschreibt keinen Namen, der inzwischen woanders geändert wurde, und behält das Getippte", async () => {
  await open("Plan");
  saved = "From the Mac";
  draw(); // der neue Name ist schon angekommen
  act("set", "name", "Plan 2027");
  act("save");
  await vi.waitFor(() => expect(sent?.error).toMatch(/changed to “From the Mac”/));
  expect([saved, field().value]).toEqual(["From the Mac", "Plan 2027"]);
  expect(sent?.busy).toBeUndefined();
  expect(sent).toBeTruthy();
  // Noch einmal „Save“ ist keine Zustimmung.
  act("save");
  await vi.waitFor(() => expect(command).toHaveBeenCalledTimes(2));
  expect(saved).toBe("From the Mac");
});

it("nennt den fremden Namen auch dann, wenn die Ablehnung vor der Titeländerung ankommt", async () => {
  await open("Plan");
  act("set", "name", "Plan 2027");
  saved = "From the Mac"; // Nur der Host weiß es schon. Kein draw() vor der Antwort.
  act("save");
  await vi.waitFor(() => expect(sent?.error).toContain("changed to “From the Mac”"));
  expect(pageInfo).toHaveBeenCalledWith(["db"]);
  expect(field().value).toBe("Plan 2027");
  expect(sent?.busy).toBeUndefined();
  expect(saved).toBe("From the Mac");
});

it("bei einer Sperre mit unverändertem Titel meldet auch die Ablehnung des Hosts keine Umbenennung", async () => {
  await open("Plan");
  command.mockResolvedValueOnce(false);
  act("set", "name", "Plan 2027");
  act("save");
  await vi.waitFor(() => expect(sent?.error).toContain("can’t be edited now"));
  expect(field().value).toBe("Plan 2027");
  expect(saved).toBe("Plan");
});

it("behält den Entwurf bei einem Lesefehler, ohne eine Sperre zu behaupten", async () => {
  await open("Plan");
  command.mockResolvedValueOnce(false);
  pageInfo.mockRejectedValueOnce(new Error("offline"));
  act("set", "name", "Plan 2027");
  act("save");
  await vi.waitFor(() => expect(sent?.error).toBe("Name not saved. Copy your text, then open Rename again."));
  expect(field().value).toBe("Plan 2027");
});

it("„Save“ ohne Änderung schreibt nichts, auch nicht über einen neuen Namen", async () => {
  await open("Plan");
  saved = "From the Mac";
  act("save");
  await vi.waitFor(() => expect(sent).toBeNull());
  expect(command).not.toHaveBeenCalled();
  expect(saved).toBe("From the Mac");
});

it("speichert den neuen Namen und schließt", async () => {
  await open("Plan");
  act("set", "name", "  Plan 2027 ");
  act("save");
  await vi.waitFor(() => expect(sent).toBeNull());
  expect(saved).toBe("Plan 2027");
});

it("ohne Namen steht „Untitled“ nur als Platzhalter da, und leer lässt sich nicht speichern", async () => {
  await open("");
  expect(field()).toMatchObject({ value: "", placeholder: "Untitled" });
  act("set", "name", "   ");
  expect(sent?.save?.disabled).toBe(true);
  act("save");
  expect(command).not.toHaveBeenCalled();
  act("set", "name", "Plan");
  act("save");
  await vi.waitFor(() => expect(saved).toBe("Plan"));
});

it("Abbrechen verwirft", async () => {
  await open("Plan");
  act("set", "name", "Something else");
  act("close");
  await vi.waitFor(() => expect(sent).toBeNull());
  expect(command).not.toHaveBeenCalled();
});

it("ein Zeilenumbruch wird zum Leerzeichen", async () => {
  await open("Plan");
  act("set", "name", "Plan\r\nfor\n\n2027");
  expect(field().value).toBe("Plan for 2027");
  act("save");
  await vi.waitFor(() => expect(saved).toBe("Plan for 2027"));
});

it("wird die Datenbank währenddessen nur lesbar, bleibt das Blatt mit dem Getippten und sagt es", async () => {
  await open("Plan");
  act("set", "name", "Plan 2027");
  may = false;
  draw();
  expect(rename).toBeUndefined();
  act("save");
  await vi.waitFor(() => expect(sent?.error).toMatch(/can’t be edited now/));
  expect(field().value).toBe("Plan 2027");
  expect(command).not.toHaveBeenCalled();
  act("close");
  await vi.waitFor(() => expect(sent).toBeNull());
  // Und es geht später nicht von selbst wieder auf.
  may = true;
  draw();
  expect(sent).toBeNull();
});

it("gehört zu seiner Seite: Auf der nächsten steht es nicht, und zurück geht es nicht wieder auf", async () => {
  await open("Plan");
  pageID = "other";
  draw();
  await vi.waitFor(() => expect(sent).toBeNull());
  pageID = "db";
  draw();
  expect(sent).toBeNull();
});
