// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Geschriebenes in den Kommentaren geht nicht verloren: zweite Änderung, späte Antwort, gelöschter Kommentar (Astra, 27.12.2026).
import { flushSync } from "react-dom";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { PageDiscussion } from "./PageDiscussion.js";

vi.mock("@based/ui/astryx", async (original) => {
  const all = await original<typeof import("@based/ui/astryx")>();
  // Die Einträge des Menüs stehen als Knöpfe da: Aufklappen kann jsdom nicht.
  return { ...all, BasedMenu: (p: { label: string; items: { label?: string; onSelect?: () => void }[] }) => <>{p.items.map((i) => <button key={i.label} aria-label={`${i.label} ${p.label}`} onClick={i.onSelect} />)}</> };
});

const place = document.createElement("aside");
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  HTMLElement.prototype.scrollIntoView = () => undefined;
  document.body.append(place);
});
afterEach(() => { place.remove(); vi.unstubAllGlobals(); });

const comment = (id: string, name: string, body: string) => ({ id, name, body, atMs: 1, canEdit: true, canDelete: true, canResolve: true });
async function open() {
  let comments = [comment("a", "Ann", "First"), comment("b", "Ben", "Second")];
  let send: () => void = () => undefined;
  const heard = new Set<() => void>(), state = { agents: {}, status: { state: "local" } };
  const client = {
    subscribe: (f: () => void) => { heard.add(f); return () => heard.delete(f); }, getState: () => state,
    agents: (q: { op: string; message?: unknown }) => q.message || q.op === "changePageComment" ? new Promise<void>((r) => { send = r; }) : Promise.resolve({ comments, canComment: true }),
  } as unknown as StoreClient;
  const view = mountView(<PageDiscussion client={client} pageID="p" place={place} />);
  const by = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const head = () => flushSync(() => document.querySelector<HTMLButtonElement>("button[aria-label^='Page comments']")!.click());
  await vi.waitFor(() => expect(document.querySelector("button[aria-label='Page comments, 2']")).toBeTruthy());
  head();
  await vi.waitFor(() => expect(view.maybeField("New comment")).toBeTruthy());
  return { view, head, edit: (name: string) => flushSync(() => by(`Edit Actions for comment by ${name}`).click()), answer: () => send(),
    more: (n: number) => { comments = [...comments, comment("c" + n, "Cat", "More")]; },
    lose: (id: string) => { comments = comments.filter((c) => c.id !== id); state.agents = {}; flushSync(() => heard.forEach((f) => f())); } };
}

it("wer mitten in einer Änderung eine zweite beginnt, findet die erste danach wieder vor", async () => {
  const { view, edit } = await open();
  try {
    edit("Ann");
    view.type("Edit comment", "First, but better");
    edit("Ben");
    expect(view.field("Edit comment").value).toBe("Second");
    // Der Knopf zeigt seine Taste (Esc) mit an, darum über die Bearbeitung statt über den Text
    flushSync(() => document.querySelector<HTMLButtonElement>(".discussion-edit button[aria-keyshortcuts='Escape']")!.click());
    expect(view.field("Edit comment").value).toBe("First, but better");
  } finally { view.close(); }
});

it("Esc in der Bearbeitung bricht nur die Bearbeitung ab, nicht das Fenster darum", async () => {
  const { view, edit } = await open();
  const outer = vi.fn();
  window.addEventListener("keydown", outer);
  try {
    edit("Ann");
    const field = view.field("Edit comment");
    expect(document.activeElement).toBe(field);
    view.key(field, { key: "Escape" });
    expect(view.maybeField("Edit comment")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
  } finally { window.removeEventListener("keydown", outer); view.close(); }
});

it("eine späte Antwort leert nicht, was danach geschrieben wurde", async () => {
  const { view, head, answer } = await open();
  try {
    view.type("New comment", "Sent");
    view.press("Post comment");
    head();
    head();
    view.type("New comment", "Written afterwards");
    answer();
    await new Promise((r) => setTimeout(r, 20));
    expect(view.field("New comment").value).toBe("Written afterwards");
  } finally { view.close(); }
});

it("wird der Kommentar anderswo gelöscht, bleibt der geänderte Text zum Kopieren", async () => {
  const { view, edit, lose } = await open();
  try {
    edit("Ben");
    view.type("Edit comment", "Second, longer");
    lose("b");
    await vi.waitFor(() => expect(view.host.ownerDocument.body.textContent).toContain("This comment was deleted"));
    expect(view.field("Edit comment").value).toBe("Second, longer");
    view.press("Discard");
    expect(view.maybeField("New comment")).toBeTruthy();
  } finally { view.close(); }
});

it("„Refresh“ zieht die Zahl am Knopf mit der Liste nach", async () => {
  vi.useFakeTimers({ toFake: ["setInterval"] });
  const { view, more } = await open();
  try {
    more(1);
    vi.advanceTimersByTime(15_000);
    await vi.waitFor(() => expect(document.querySelectorAll("[data-testid=page-comment]")).toHaveLength(3));
    expect(document.querySelector("button[aria-label='Page comments, 3']")).toBeTruthy();
  } finally { view.close(); vi.useRealTimers(); }
});
