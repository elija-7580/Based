// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useChatScroll } from "./useChatScroll.js";

// jsdom kennt kein Layout: Höhe und Rollstand stehen hier fest, das scroll-Ereignis und der ResizeObserver kommen von Hand,
// weil es auf ihre Reihenfolge ankommt.
let height = 1000, view = 400, top = 0, resized: (() => void)[] = [], root: Root;
let scroller: ReturnType<typeof useChatScroll>;
const log = () => document.querySelector<HTMLElement>("[role=log]")!;
const grow = () => { for (const run of [...resized]) run(); };
/** Nur der Inhalt hat eine andere Größe, das Feld nicht (sein Beobachter kommt zuletzt dazu). */
const growContent = () => flushSync(() => resized.at(-1)?.());

type Items = readonly { kind: string }[];
/** Wie `Turn` im Gespräch mit dem Hauptagenten: meldet neuen Inhalt, sobald er dasteht, also vor den Effekten des Verlaufs. */
function Turn({ items, onGrow }: { items: Items; onGrow: () => void }) {
  useLayoutEffect(onGrow, [items]);
  return <p />;
}
function Log({ owner, chat = "a", items = ITEMS, asking = true, turns = false }: { owner?: object; chat?: string; items?: Items; asking?: boolean; turns?: boolean }) {
  scroller = useChatScroll(chat, true, false, items, asking, owner);
  return <section ref={scroller.messages} role="log" data-away={scroller.away || undefined}>
    {turns ? <Turn key={chat} items={items} onGrow={scroller.settle} /> : <p />}
  </section>;
}
const ITEMS: Items = [{ kind: "user" }];
/** Ein Stück Antwort: neue Einträge, keine neue eigene Nachricht. */
const answered = (): Items => [...ITEMS, { kind: "assistant" }];
const show = (node: ReactNode) => flushSync(() => root.render(node));
/** Das Ereignis kommt erst mit dem nächsten Bild, `top` steht schon vorher da. */
const report = () => flushSync(() => log().dispatchEvent(new Event("scroll")));
/** Der Browser setzt den Rollstand zurück, sobald der Verlauf kürzer oder sein Feld höher ist. */
const layout = (next: { height?: number; view?: number }) => {
  height = next.height ?? height; view = next.view ?? view;
  top = Math.max(0, Math.min(top, height - view));
};

beforeEach(() => {
  height = 1000; view = 400; top = 0; resized = [];
  vi.stubGlobal("ResizeObserver", class { constructor(private run: () => void) {} observe() { resized.push(this.run); } disconnect() { resized = resized.filter((r) => r !== this.run); } });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => view);
  vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(() => top);
  vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((v) => { top = Math.max(0, Math.min(v, height - view)); });
  const host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
  flushSync(() => root.render(<Log />));
});
afterEach(() => { flushSync(() => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test("wächst die Freigabe, bevor das eigene Rollen gemeldet ist, bleibt der Chat am Ende", () => {
  expect(top).toBe(600);
  height = 1200; // die Karte wächst, dann erst kommt das Ereignis zum Rollen von eben
  flushSync(() => log().dispatchEvent(new Event("scroll")));
  grow();
  expect(top).toBe(800);
  expect(log().dataset.away).toBeUndefined();
});

test("wer selbst nach oben rollt, bleibt dort, auch wenn die Karte wächst", () => {
  top = 300;
  flushSync(() => log().dispatchEvent(new Event("scroll")));
  height = 1200;
  flushSync(grow);
  expect(top).toBe(300);
  expect(log().dataset.away).toBe("true");
});

test("docking restores the reading position after reflow, only in the same workspace and conversation", () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  const owner = {};
  flushSync(() => root.render(<Log key="panel" owner={owner} />));
  top = 300;
  flushSync(() => log().dispatchEvent(new Event("scroll")));
  width.mockReturnValue(900);
  height = 1600;
  flushSync(() => root.render(<Log key="page" owner={owner} />));
  expect(top).toBe(600);
  expect(log().dataset.away).toBe("true");
  flushSync(() => root.render(<Log key="other" owner={owner} chat="b" />));
  expect(top).toBe(1200);
  flushSync(() => root.render(<Log key="back" owner={owner} />));
  expect(top).toBe(600);
  flushSync(() => root.render(<Log key="workspace" owner={{}} />));
  expect(top).toBe(1200);
});

test("returning after a late answer keeps the same line at the same width", () => {
  const owner = {};
  flushSync(() => root.render(<Log owner={owner} />));
  top = 300;
  flushSync(() => log().dispatchEvent(new Event("scroll")));
  flushSync(() => root.render(null));
  height = 1600;
  top = 0;
  flushSync(() => root.render(<Log owner={owner} />));
  expect(top).toBe(300);
  expect(log().dataset.away).toBe("true");
});

// #1065: Der Rollstand ist schon geändert, das Ereignis dazu steht noch aus, und gerade jetzt kommt Inhalt dazu.
const arrivals: [string, () => void][] = [
  ["neue Einträge", () => show(<Log items={answered()} />)],
  ["ein gewachsener Beitrag", () => show(<Log turns items={answered()} />)],
  ["später geladener Inhalt", () => flushSync(() => scroller.settle())],
  ["eine andere Größe", () => flushSync(grow)],
];
test.each(arrivals)("wer hochrollt, bleibt dort, auch wenn vor dem Ereignis noch etwas kommt: %s", (_, arrive) => {
  top = 300;
  layout({ height: 1200 });
  arrive();
  expect(top).toBe(300);
  expect(log().dataset.away).toBe("true");
  report();
  layout({ height: 1400 });
  arrive();
  expect(top).toBe(300);
  expect(log().dataset.away).toBe("true");
});

test.each(arrivals)("wer am Ende liest, bleibt am Ende: %s", (_, arrive) => {
  for (const next of [1200, 1210, 1600]) {
    layout({ height: next });
    arrive();
    expect(top).toBe(next - 400);
    report();
  }
  top -= 20; // ein Stück über dem Ende zählt noch als Ende
  report();
  layout({ height: 1800 });
  arrive();
  expect(top).toBe(1400);
  expect(log().dataset.away).toBeUndefined();
});

test("auch langsames Hochrollen in kleinen Schritten löst sich vom Ende", () => {
  top = 585;
  report();
  top = 570; // erst beide Schritte zusammen sind mehr als „am Ende“
  layout({ height: 1200 });
  show(<Log items={answered()} />);
  expect(top).toBe(570);
  expect(log().dataset.away).toBe("true");
});

test("nach dem Aufklappen am Ende springt das erste Stück Hochrollen nicht nach unten", () => {
  show(<Log asking={false} />);
  layout({ height: 1300 });
  growContent(); // ohne dass eine Antwort dazukommt
  expect(top).toBe(600);
  top = 590;
  report();
  expect(top).toBe(590);
  expect(log().dataset.away).toBe("true");
});

test("ein kürzerer Verlauf ist kein Hochrollen", () => {
  layout({ height: 700 });
  show(<Log items={answered()} />);
  layout({ height: 900 });
  show(<Log items={answered()} />);
  expect(top).toBe(500);
  report();
  expect(log().dataset.away).toBeUndefined();
});

test("schrumpft der Verlauf ohne neue Einträge und wächst vor dem Ereignis wieder, folgt er weiter", () => {
  show(<Log asking={false} />);
  layout({ height: 700 });
  growContent();
  layout({ height: 900 });
  show(<Log asking={false} items={answered()} />);
  expect(top).toBe(500);
  report();
  expect(log().dataset.away).toBeUndefined();
});

test.each([["höheres", 600], ["niedrigeres", 300]])("ein %s Feld für den Verlauf ist kein Hochrollen", (_, next) => {
  layout({ view: next });
  layout({ height: 1300 });
  show(<Log items={answered()} />);
  expect(top).toBe(1300 - next);
  report();
  expect(log().dataset.away).toBeUndefined();
});

test("federt der Verlauf am Ende zurück, folgt er weiter", () => {
  top = 640; // WebKit meldet beim Federn eine Stelle hinter dem Ende
  report();
  top = 600;
  layout({ height: 1200 });
  show(<Log items={answered()} />);
  expect(top).toBe(800);
  expect(log().dataset.away).toBeUndefined();
});

test("Jump to latest geht ans Ende und folgt wieder", () => {
  top = 300;
  layout({ height: 1200 });
  show(<Log items={answered()} />);
  expect(log().dataset.away).toBe("true");
  flushSync(() => scroller.latest());
  expect(top).toBe(800);
  expect(log().dataset.away).toBeUndefined();
  layout({ height: 1500 });
  show(<Log items={answered()} />);
  report();
  expect(top).toBe(1100);
  expect(log().dataset.away).toBeUndefined();
});

test("die eigene Nachricht holt den Verlauf ans Ende, auch wenn das Hochrollen noch nicht gemeldet ist", () => {
  show(<Log turns />);
  top = 300;
  layout({ height: 1200 });
  show(<Log turns items={[...answered(), { kind: "user" }]} />);
  expect(top).toBe(800);
  report();
  expect(log().dataset.away).toBeUndefined();
});

test("ein nicht gemeldetes Hochrollen gilt nicht für das nächste Gespräch", () => {
  const owner = {};
  show(<Log turns owner={owner} />);
  top = 300;
  layout({ height: 1600 });
  show(<Log turns owner={owner} chat="b" items={answered()} />);
  expect(top).toBe(1200);
  expect(log().dataset.away).toBeUndefined();
  report();
  layout({ height: 1800 });
  show(<Log turns owner={owner} chat="b" items={answered()} />);
  expect(top).toBe(1400);
  show(<Log turns owner={owner} chat="c" items={answered()} />);
  show(<Log turns owner={owner} chat="b" items={answered()} />);
  expect(top).toBe(1400);
  expect(log().dataset.away).toBeUndefined();
});
