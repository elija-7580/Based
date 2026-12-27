// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { signInSheet } from "./signInSheet.js";

type Asked = { op: string; url?: string };
function shell() {
  const asked: Asked[] = [], answers: ((opened: unknown) => void)[] = [];
  Object.assign(window, { basedShell: { screens: true }, webkit: { messageHandlers: { basedBars: { postMessage: (body: Asked) => {
    asked.push(body);
    return body.url ? new Promise((done) => answers.push(done)) : Promise.resolve(true);
  } } } } });
  return { asked, answers };
}
afterEach(() => { Reflect.deleteProperty(window, "basedShell"); Reflect.deleteProperty(window, "webkit"); });

it("ein abgelöster Versuch schließt nicht das Blatt des nächsten", async () => {
  const { asked, answers } = shell(), first = signInSheet()!, second = signInSheet()!;
  first.open("https://a.example/");
  second.open("https://b.example/");
  first.close();
  expect(asked.map((a) => a.url)).toEqual(["https://a.example/", "https://b.example/"]);
  second.close();
  expect(asked.at(-1)).toEqual({ op: "signin" });
  answers[1]!(true);
  await vi.waitFor(() => expect(second.closed).toBe(true));
  expect(second.failed).toBe(false);
});

it("ein Blatt, das iOS nicht zeigen konnte, ist nicht einfach geschlossen", async () => {
  const { answers } = shell(), sheet = signInSheet()!;
  sheet.open("https://a.example/");
  answers[0]!(false);
  await vi.waitFor(() => expect(sheet.closed).toBe(true));
  expect(sheet.failed).toBe(true);
});

it("öffnet derselbe Versuch zweimal, gilt die späte Antwort des ersten Blatts nicht dem zweiten (Astra Pro P7-032)", async () => {
  const { asked, answers } = shell(), sheet = signInSheet()!;
  sheet.open("https://a.example/");
  sheet.open("https://b.example/");
  answers[0]!(false);
  await new Promise((done) => setTimeout(done, 0));
  expect([sheet.closed, sheet.failed]).toEqual([false, false]);
  sheet.close();
  expect(asked.at(-1)).toEqual({ op: "signin" });
  answers[1]!(true);
  await vi.waitFor(() => expect(sheet.closed).toBe(true));
  expect(sheet.failed).toBe(false);
});
