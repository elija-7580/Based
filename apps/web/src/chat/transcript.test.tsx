// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Beim Streamen zeichnet nur die wachsende Antwort neu. Gezählt statt gestoppt: jede fertige Antwort fragt beim Zeichnen
// einmal nach Zusätzen (`turnExtras`), jeder Eintrag behält sein Objekt.
import { foldTranscript, type StoredChatEvent } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AnswerHooksContext, ChatMessages, type MessageActions } from "./ChatMessages.js";
import { TranscriptFolder } from "./transcript.js";

const turn = (n: number): StoredChatEvent[] => [
  { type: "userMessage", text: `Question ${n}` },
  { type: "text", text: `Answer ${n}` },
  { type: "result", text: `Answer ${n}`, isError: false },
] as StoredChatEvent[];
const history = [...turn(1), ...turn(2), ...turn(3)];
const open: StoredChatEvent[] = [...history, { type: "userMessage", text: "More" }, { type: "textDelta", text: "One" }] as StoredChatEvent[];

test("fertige Einträge behalten ihr Objekt, der offene bekommt je Stück ein neues", () => {
  const folder = new TranscriptFolder();
  const a = folder.update(open).items;
  const b = folder.update([...open, { type: "textDelta", text: " two" } as StoredChatEvent]).items;
  expect(b).toHaveLength(8);
  expect(b.slice(0, 7).every((item, i) => item === a[i])).toBe(true);
  expect(b[7]).not.toBe(a[7]);
  expect(b[7]).toMatchObject({ turn: { parts: [{ text: "One two" }] } });
});

test("fortgeschrieben steht dasselbe da wie neu gefaltet, auch nach einem gekürzten oder anderen Verlauf", () => {
  const folder = new TranscriptFolder();
  for (let n = 0; n <= open.length; n++) expect(folder.update(open.slice(0, n)).items).toEqual(foldTranscript(open.slice(0, n)).items);
  for (const events of [open.slice(0, 4), [...turn(9), ...open.slice(3)], history]) {
    const now = folder.update(events);
    expect(now.items).toEqual(foldTranscript(events).items);
    expect(now.usage).toEqual(foldTranscript(events).usage);
  }
});

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

test("wächst die letzte Antwort oder zeichnet die Eingabe neu, bleiben die fertigen stehen", () => {
  const drawn = vi.fn(() => null);
  const hooks = { useText: (text: string) => text, turnExtras: drawn };
  const folder = new TranscriptFolder();
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  // Wie im echten Chat: Rückrufe und Aktionen sind bei jedem Zeichnen neue Objekte.
  const draw = (events: readonly StoredChatEvent[], busy: boolean) => {
    const actions: MessageActions = { busy, edit: () => undefined, rewrite: () => undefined };
    flushSync(() => root.render(
      <AnswerHooksContext.Provider value={hooks}>
        <ChatMessages items={folder.update(events).items} running={busy} approvals={[]} onAnswer={() => undefined} onRetry={() => undefined} empty={null} actions={actions} />
      </AnswerHooksContext.Provider>));
  };
  draw(open, true);
  expect(drawn.mock.calls.length).toBeGreaterThanOrEqual(3);
  drawn.mockClear();
  draw(open, true);
  expect(drawn).not.toHaveBeenCalled();
  let events = open;
  for (let i = 0; i < 5; i++) draw(events = [...events, { type: "textDelta", text: " more" } as StoredChatEvent], true);
  // Höchstens die wachsende Antwort (Frage 4), nie eine fertige.
  expect((drawn.mock.calls as unknown[][]).every(([ordinal]) => ordinal === 4)).toBe(true);
  flushSync(() => root.unmount());
});

test("ein offenes Menü speichert die Antwort des Chats, in dem es aufging, auch wenn inzwischen ein anderer dasteht", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  const saved: string[] = [];
  const draw = (chat: string, events: readonly StoredChatEvent[]) => {
    const actions: MessageActions = { busy: false, edit: () => undefined, rewrite: () => undefined, savePage: (n) => { saved.push(`${chat} ${n}`); } };
    flushSync(() => root.render(<ChatMessages items={foldTranscript(events).items} running={false} approvals={[]} onAnswer={() => undefined} onRetry={() => undefined} empty={null} actions={actions} />));
  };
  draw("first", turn(1));
  flushSync(() => document.querySelector<HTMLElement>("[data-testid=chat-more]")!.click());
  const item = await vi.waitFor(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((x) => x.textContent!.includes("Save as page"))!);
  expect(item).toBeTruthy();
  draw("second", turn(7));
  flushSync(() => item.click());
  await vi.waitFor(() => expect(saved).toEqual(["first 1"]));
  flushSync(() => root.unmount());
});
