// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Zugangsdaten und Zustimmungen gelten für das Ziel, für das sie gegeben wurden, nicht für das nächste.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { AnswerImage } from "./AnswerParts.js";
import { AiConfig } from "./aiConfig.js";
import { Controls } from "./ConnectedDevices.js";
import { ProviderEditor } from "./ProviderEditor.js";

let view: ReturnType<typeof mountView> | undefined;
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { view?.close(); view = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

it("Anbieter: ein eingetippter Schlüssel geht nicht an einen anderen Server", async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ data: [{ id: "m" }] }));
  vi.stubGlobal("fetch", request);
  view = mountView(<ProviderEditor config={new AiConfig({ storage: undefined })} kind="compatible" />);
  // Erst der Schlüssel, dann die Adresse: das Tippen der ersten Adresse löscht ihn nicht.
  view.type("API key", "synthetic-key");
  view.type("Server", "https://one.example/v");
  view.type("Server", "https://one.example/v1");
  expect(view.field("API key").value).toBe("synthetic-key");
  view.press("Load models");
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(document.body.textContent).toContain("Choose a chat model."));
  view.type("Server", "https://one.example/v2");
  expect(view.field("API key").value).toBe("synthetic-key");
  view.type("Server", "https://two.example/v1");
  expect(view.field("API key").value).toBe("");
  expect(document.body.textContent).toContain("Enter the key for this server.");
});

it("Bild aus dem Netz: die Zustimmung gilt nur für diese Adresse", () => {
  view = mountView(<AnswerImage src="https://one.example/a.png" alt="A" />);
  view.press("Load image");
  expect(document.querySelector("img")?.src).toBe("https://one.example/a.png");
  view.render(<AnswerImage src="https://two.example/b.png" alt="B" />);
  expect(document.querySelector("img")).toBeNull();
  expect(view.maybeButton("Load image")).toBeTruthy();
});

it("Geräte: verschwindet die Sitzung oder wechselt ihre Seite, landet die private Eingabe nirgends sonst", async () => {
  vi.useFakeTimers();
  const session = (id: string, origin: string) => ({ id, origin, manual: true });
  let sessions = [session("a", "https://bank.example"), session("b", "https://other.example")];
  const acts: { op: string; session?: string }[] = [];
  const act = vi.fn(async (_d: string, _a: string, action: { op: string; session?: string }) => {
    if (action.op === "status") return { text: JSON.stringify({ stopped: false, platform: "test", sessions, origins: [], apps: [], folders: [], commands: [], vision: false, history: [] }) };
    if (action.op === "preview") return { text: "", jpeg: "AAAA" + action.session };
    acts.push(action);
    return { text: "" };
  });
  const settle = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); await vi.advanceTimersByTimeAsync(20); };
  view = mountView(<Controls device="d" agent="chat" connection={{ devices: [], act } as never} />);
  // Bis das Bild da ist: Unter Last braucht React dafür mehr als ein paar Schritte der gestellten Uhr.
  await vi.waitFor(() => expect(document.querySelector("img")?.src ?? "").toContain("AAAAa"));
  view.type("Private input", "synthetic-secret");
  // Andere Seite in derselben Sitzung
  sessions = [session("a", "https://evil.example"), sessions[1]!];
  await settle(1100);
  await vi.waitFor(() => expect(view!.field("Private input").value).toBe(""));
  view.type("Private input", "synthetic-secret");
  // Sitzung weg: nichts springt von selbst auf die andere
  sessions = [sessions[1]!];
  await settle(1100);
  await vi.waitFor(() => expect(document.body.textContent).toContain("This session ended."));
  expect(view.maybeField("Private input")).toBeNull();
  expect(document.querySelector("img")).toBeNull();
  expect(acts).toEqual([]);
});
