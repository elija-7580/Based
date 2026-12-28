// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { MailFolder } from "@based/brain/mail";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { firstLetter, mailLink, NativeRemind, sharedTargets } from "./NativeMail.js";

const folder = (role: string, path: string) => ({ accountId: "a", role, path, name: path, unread: 0 }) as unknown as MailFolder;
const s = { folders: [folder("inbox", "INBOX"), folder("archive", "Archive"), folder("other", "Invoices"), folder("sent", "Sent")] };

it("bietet für Gewählte aus verschiedenen Ordnern in jeder Reihenfolge dieselben Ziele an", () => {
  const one = { accountId: "a", origin: "inbox" }, two = { accountId: "a", origin: "archive" };
  const ids = (chosen: { accountId: string; origin?: string }[]) => sharedTargets(s, chosen, "inbox").map((f) => f.id);
  expect(ids([one, two])).toEqual(["inbox", "archive", "Invoices"]);
  expect(ids([two, one])).toEqual(["inbox", "archive", "Invoices"]);
  // Alle aus demselben: Dorthin geht es nicht noch einmal.
  expect(ids([one, { accountId: "a" }])).toEqual(["archive", "Invoices"]);
  expect(ids([one, { accountId: "b", origin: "inbox" }])).toEqual([]);
  expect(ids([])).toEqual([]);
});

it("liest einen Mail-Link ganz", () => {
  expect(mailLink("mailto:qa@example.org?subject=Rechnung&body=Hallo%0D%0AWelt&cc=b@x.example&bcc=c@x.example"))
    .toEqual({ to: ["qa@example.org"], cc: "b@x.example", bcc: "c@x.example", subject: "Rechnung", text: "Hallo\nWelt" });
  expect(mailLink("mailto:?subject=Test")).toEqual({ to: [], cc: "", bcc: "", subject: "Test", text: "" });
  expect(mailLink("MAILTO:a@x.example,b@x.example?to=c@x.example").to).toEqual(["a@x.example", "b@x.example", "c@x.example"]);
  // Ein Plus ist ein Plus, ein kaputtes Prozent kein Grund für nichts, und ein Umbruch macht keine zweite Kopfzeile.
  expect(mailLink("mailto:a+b@x.example?subject=100%&attach=/etc/passwd")).toEqual({ to: ["a+b@x.example"], cc: "", bcc: "", subject: "100%", text: "" });
  expect(mailLink("mailto:a@x.example?subject=A%0ABcc:%20b@x.example").subject).toBe("A Bcc: b@x.example");
});

it("nimmt das erste Zeichen ganz", () => {
  expect(["😀 Ada", "𝔸da", "ada", "👩‍👩‍👧 Haus", "élan", ""].map(firstLetter)).toEqual(["😀", "𝔸", "A", "👩‍👩‍👧", "É", ""]);
});

type Form = { save?: { disabled?: true }; sections: { note?: string }[] };
type Shell = { basedShell?: unknown; webkit?: unknown; basedScreens?: { act(part: string, name: string, ...values: unknown[]): unknown } };
const shell = window as unknown as Shell;
let end: () => void = () => undefined;
afterEach(() => { end(); end = () => undefined; vi.useRealTimers(); delete shell.webkit; delete shell.basedShell; });

it("sagt beim Tipp, dass die gewählte Zeit inzwischen vorbei ist", () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 26, 10, 0, 30) });
  let form: Form | null = null;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { part?: string; model: Form | null }) => { if (m.part === "form") form = m.model; return true; } } } };
  const root = createRoot(document.createElement("main")), pick = vi.fn(), shown = () => form!;
  flushSync(() => root.render(<NativeRemind thread={undefined} onPick={pick} onClose={() => undefined} />));
  end = () => { flushSync(() => root.unmount()); };
  flushSync(() => { void shell.basedScreens!.act("form", "press", "own"); });
  flushSync(() => { void shell.basedScreens!.act("form", "set", "at", "2026-12-26 10:01"); });
  expect(shown().save?.disabled).toBeUndefined();
  vi.setSystemTime(new Date(2026, 11, 26, 10, 1, 5));
  flushSync(() => { void shell.basedScreens!.act("form", "save"); });
  expect(pick).not.toHaveBeenCalled();
  expect(shown().save?.disabled).toBe(true);
  expect(shown().sections[0]!.note).toBe("Choose a time in the future.");
});

it("ein Vorschlag von gestern erinnert nicht an einen anderen Tag (B3-028)", () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 26, 23, 59, 30) });
  type Times = { sections: { items: { id: string; label: string }[] }[] };
  let form: Times | null = null;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { part?: string; model: Times | null }) => { if (m.part === "form") form = m.model; return true; } } } };
  const root = createRoot(document.createElement("main")), pick = vi.fn();
  const draw = () => flushSync(() => root.render(<NativeRemind thread={undefined} onPick={pick} onClose={() => undefined} />));
  const tomorrow = () => form!.sections[0]!.items.find((x) => x.label === "Tomorrow")!.id;
  draw();
  end = () => { flushSync(() => root.unmount()); };
  const seen = tomorrow();
  vi.setSystemTime(new Date(2026, 11, 27, 0, 0, 30));
  draw();
  flushSync(() => { void shell.basedScreens!.act("form", "press", seen); });
  expect(pick).not.toHaveBeenCalled();
  flushSync(() => { void shell.basedScreens!.act("form", "press", tomorrow()); });
  expect(pick).toHaveBeenCalledExactlyOnceWith({ at: new Date(2026, 11, 28, 8).getTime(), kind: "later" });
});
