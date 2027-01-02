// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Audit A-R1: jeder Weg hinaus aus einem ungespeicherten Entwurf fragt denselben Besitzer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { anyDirtyDraft, confirmLeave, dirtyDraft, registerDraft, type DraftOwner } from "./draftGuard.js";
import { prompts } from "./prompts.js";
import { History, type Route, type TabsStorage } from "./router.js";

function fakeWindow(hash = "") {
  const win = {
    location: { hash },
    history: {
      state: null as unknown,
      pushState(s: unknown, _t: string, url: string) { this.state = s; win.location.hash = url; },
      replaceState(s: unknown, _t: string, url: string) { this.state = s; win.location.hash = url; },
    },
    addEventListener: () => undefined,
  };
  return win as unknown as Pick<Window, "location" | "history" | "addEventListener">;
}
const tabs: TabsStorage = { load: () => undefined, save: () => undefined };
const page = (id: string): Route => ({ name: "page", id });
const flush = () => new Promise((r) => setTimeout(r, 0));

let off: (() => void) | undefined;
afterEach(() => { off?.(); off = undefined; vi.useRealTimers(); while (prompts.current()) prompts.settle(prompts.current()!.id, true); });

function owner(over: Partial<DraftOwner> = {}): DraftOwner & { saved: number; discarded: number } {
  const o = { label: "notes.txt", saved: 0, discarded: 0, dirty: () => true, save: async () => { o.saved += 1; return true; }, discard: () => { o.discarded += 1; }, ...over };
  return o;
}

describe("confirmLeave", () => {
  it("ohne Entwurf geht es sofort weiter, ohne zu fragen", async () => {
    const ask = vi.fn();
    expect(await confirmLeave(undefined, ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("Save speichert, Discard verwirft, Keep editing bleibt", async () => {
    const o = owner();
    off = registerDraft(o);
    expect(await confirmLeave(undefined, async () => "ok")).toBe(true);
    expect(o.saved).toBe(1);
    expect(await confirmLeave(undefined, async () => "alt")).toBe(true);
    expect(o.discarded).toBe(1);
    expect(await confirmLeave(undefined, async () => "cancel")).toBe(false);
  });

  it("fehlgeschlagenes Speichern lässt den Entwurf stehen", async () => {
    off = registerDraft(owner({ save: async () => false }));
    expect(await confirmLeave(undefined, async () => "ok")).toBe(false);
  });

  it("abgelehntes Speichern bleibt ebenso beim Entwurf, und der nächste Versuch fragt wieder", async () => {
    let broken = true;
    off = registerDraft(owner({ save: async () => { if (broken) throw new Error("offline"); return true; } }));
    expect(await confirmLeave(undefined, async () => "ok")).toBe(false);
    broken = false;
    expect(await confirmLeave(undefined, async () => "ok")).toBe(true);
  });

  it("hängendes Speichern hält niemanden fest: nach der Grenze bleibt man, es steht da, und der nächste Versuch geht", async () => {
    vi.useFakeTimers();
    let finish = (_ok: boolean) => {}, sending = false;
    // Wie Termin und Notiz: Solange sie senden, melden sie sich nicht als offen.
    off = registerDraft(owner({ dirty: () => !sending, save: () => { sending = true; return new Promise((r) => { finish = r; }); } }));
    const ask = vi.fn(async () => "ok" as const);
    const left = vi.fn();
    void confirmLeave(undefined, ask).then(left);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(left).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(left).toHaveBeenCalledExactlyOnceWith(false);
    expect(prompts.current()?.text).toContain("“notes.txt”");
    // Noch unterwegs: Wer jetzt neu lädt, verlöre es.
    expect(anyDirtyDraft()).toBe(true);
    sending = false;
    const again = confirmLeave(undefined, ask);
    await vi.advanceTimersByTimeAsync(0);
    expect(ask).toHaveBeenCalledTimes(2);
    finish(true);
    expect(await again).toBe(true);
    sending = true;
    expect(anyDirtyDraft()).toBe(false);
  });

  it("die Entscheidung selbst hat keine Frist, und Verworfenes zählt nicht mehr", async () => {
    vi.useFakeTimers();
    let sending = false, answer = (_a: "ok" | "alt" | "cancel") => {};
    off = registerDraft(owner({ dirty: () => !sending, save: () => { sending = true; return new Promise(() => {}); } }));
    const ask = () => new Promise<"ok" | "alt" | "cancel">((r) => { answer = r; });
    const left = vi.fn();
    void confirmLeave(undefined, ask).then(left);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(left).not.toHaveBeenCalled();
    answer("ok");
    await vi.advanceTimersByTimeAsync(10_100);
    expect(left).toHaveBeenLastCalledWith(false);
    sending = false;
    void confirmLeave(undefined, ask).then(left);
    await vi.advanceTimersByTimeAsync(0);
    sending = true;
    answer("alt");
    await vi.advanceTimersByTimeAsync(0);
    expect(left).toHaveBeenLastCalledWith(true);
    expect(anyDirtyDraft()).toBe(false);
  });

  it("zwei Entwürfe: jeder bekommt seine eigene Antwort, die Fragen kommen nacheinander", async () => {
    const [a, b] = [owner({ label: "a" }), owner({ label: "b" })];
    const asked: { text: string; answer: (v: "ok" | "alt" | "cancel") => void }[] = [];
    const ask = (text: string) => new Promise<"ok" | "alt" | "cancel">((answer) => { asked.push({ text, answer }); });
    const first = confirmLeave(a, ask), again = confirmLeave(a, ask), second = confirmLeave(b, ask);
    await flush();
    expect(asked.map((x) => x.text)).toEqual([expect.stringContaining("“a”")]);
    asked[0]!.answer("alt");
    expect(await first && await again).toBe(true);
    await flush();
    expect(asked[1]!.text).toContain("“b”");
    asked[1]!.answer("cancel");
    expect(await second).toBe(false);
    expect([a.discarded, b.discarded]).toEqual([1, 0]);
  });

  it("Navigation fragt jeden offenen Entwurf und bleibt, sobald einer behalten wird", async () => {
    const [a, b] = [owner({ label: "a" }), owner({ label: "b" })];
    const offs = [registerDraft(a), registerDraft(b)];
    off = () => offs.forEach((f) => f());
    const answers = ["ok", "cancel"] as const;
    let n = 0;
    expect(await confirmLeave(undefined, async () => answers[n++]!)).toBe(false);
    expect([n, a.saved, b.saved, b.discarded]).toEqual([2, 1, 0, 0]);
  });

  it("ein Entwurf, der erst während der Rückfrage entsteht, wird auch gefragt", async () => {
    const [a, b] = [owner({ label: "a" }), owner({ label: "b" })];
    const offs = [registerDraft(a)];
    off = () => offs.forEach((f) => f());
    const asked: string[] = [];
    const ask = async (text: string) => { asked.push(text); if (asked.length === 1) { offs.push(registerDraft(b)); return "ok" as const; } return "cancel" as const; };
    expect(await confirmLeave(undefined, ask)).toBe(false);
    expect([asked.length, a.saved, b.discarded]).toEqual([2, 1, 0]);
  });

  it("nur der Entwurf der aktiven Hälfte zählt", () => {
    off = registerDraft(owner({ active: () => false }));
    expect(dirtyDraft()).toBeUndefined();
  });
});

describe("History mit Entwurf", () => {
  it("Navigation, Zurück und Tab schließen warten auf die Antwort", async () => {
    const h = new History(fakeWindow("#page-a"), tabs);
    let answer: (ok: boolean) => void = () => undefined;
    let dirty = false;
    h.setLeaveGuard({ needs: () => dirty, ask: () => new Promise<boolean>((r) => { answer = r; }) });
    h.navigate(page("b"));
    expect(h.route).toEqual(page("b")); // ohne Entwurf sofort
    dirty = true;
    h.back();
    expect(h.route).toEqual(page("b"));
    answer(false);
    await flush();
    expect(h.route).toEqual(page("b"));
    h.navigate(page("c"));
    answer(true);
    await flush();
    expect(h.route).toEqual(page("c"));
    const before = h.tabs.length;
    h.close();
    expect(h.tabs.length).toBe(before);
    answer(true);
    await flush();
    expect(h.tabs.length).toBe(Math.max(1, before - 1));
  });

  it("Ersetzen (gleiche Ansicht schreibt ihre Adresse fort) fragt nicht", () => {
    const h = new History(fakeWindow("#page-a"), tabs);
    h.setLeaveGuard({ needs: () => true, ask: () => new Promise<boolean>(() => undefined) });
    h.navigate(page("z"), { replace: true });
    expect(h.route).toEqual(page("z"));
  });
});

/** Ein Browser-Verlauf wie im echten Fenster: Zurück/Vor und ein Hash von Hand melden `popstate` erst nach dem Schritt. */
function browser(hash: string) {
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash }];
  let at = 0;
  const pop: (() => void)[] = [];
  const win = {
    location: { get hash() { return entries[at]!.hash; } },
    history: {
      get state() { return entries[at]!.state; },
      replaceState(state: unknown, _t: string, url: string) { entries[at] = { state, hash: url }; },
      pushState(state: unknown, _t: string, url: string) { entries.splice(++at); entries.push({ state, hash: url }); },
      go(d: number) { at += d; pop.forEach((f) => f()); },
    },
    addEventListener: (_: string, f: () => void) => pop.push(f),
  } as unknown as Pick<Window, "location" | "history" | "addEventListener">;
  return {
    win,
    hash: () => entries[at]!.hash,
    go(d: number) { at += d; pop.forEach((f) => f()); },
    type(url: string) { entries.splice(++at); entries.push({ state: null, hash: url }); pop.forEach((f) => f()); },
  };
}

/** Wächter wie in der App: ein Entwurf liegt in den Tabs `dirty`; `asked` hält fest, wofür gefragt wurde. */
function guard(h: History) {
  const g = { dirty: new Set<string>(), asked: 0, answer: async (_ok: boolean) => undefined as void };
  let open: ((ok: boolean) => void)[] = [];
  h.setLeaveGuard({
    needs: (ids) => ids.some((id) => g.dirty.has(id)),
    ask: () => { g.asked += 1; return new Promise<boolean>((r) => { open.push(r); }); },
  });
  g.answer = async (ok) => { const all = open; open = []; all.forEach((f) => f(ok)); await flush(); };
  return g;
}

describe("Zurück und Vor des Browsers mit Entwurf", () => {
  const start = () => {
    const b = browser("#page-a"), h = new History(b.win, tabs);
    h.navigate(page("b"));
    const g = guard(h);
    g.dirty.add(h.activeID);
    return { b, h, g };
  };

  it("Keep editing behält Ansicht und Adresse, auch mehrmals; Discard geht genau einen Schritt zurück", async () => {
    const { b, h, g } = start();
    for (let n = 1; n <= 3; n += 1) {
      b.go(-1);
      expect([h.route, b.hash(), g.asked]).toEqual([page("b"), "#page-b", n]);
      await g.answer(false);
      expect([h.route, b.hash()]).toEqual([page("b"), "#page-b"]);
    }
    b.go(-1);
    await g.answer(true);
    expect([h.route, b.hash(), h.canForward]).toEqual([page("a"), "#page-a", true]);
  });

  it("zweimal schnell Zurück bei offener Frage ist ein Schritt", async () => {
    const { b, h, g } = start();
    g.dirty.clear();
    h.navigate(page("c"));
    g.dirty.add(h.activeID);
    b.go(-1);
    b.go(-1);
    await g.answer(true);
    expect([h.route, b.hash()]).toEqual([page("b"), "#page-b"]);
  });

  it("Vor fragt ebenso, und Zurück danach stimmt", async () => {
    const { b, h, g } = start();
    g.dirty.clear();
    b.go(-1);
    expect(h.route).toEqual(page("a"));
    g.dirty.add(h.activeID);
    b.go(1);
    expect([h.route, b.hash()]).toEqual([page("a"), "#page-a"]);
    await g.answer(true);
    expect([h.route, b.hash()]).toEqual([page("b"), "#page-b"]);
    g.dirty.clear();
    b.go(-1);
    expect([h.route, b.hash()]).toEqual([page("a"), "#page-a"]);
  });

  it("eine Adresse von Hand (auch ein Link über location.hash) fragt; dieselbe Adresse nicht", async () => {
    const { b, h, g } = start();
    b.type("#page-b");
    expect(g.asked).toBe(0);
    b.type("#page-c");
    expect([h.route, b.hash()]).toEqual([page("b"), "#page-b"]);
    await g.answer(false);
    expect([h.route, b.hash()]).toEqual([page("b"), "#page-b"]);
    b.type("#page-c");
    await g.answer(true);
    expect([h.route, b.hash()]).toEqual([page("c"), "#page-c"]);
    g.dirty.clear();
    b.go(-1);
    expect(h.route).toEqual(page("b"));
  });
});

describe("Tabs und Hälften mit Entwurf", () => {
  const split = () => {
    const h = new History(fakeWindow("#page-a"), tabs);
    h.openBeside(page("b"));
    return { h, g: guard(h), left: h.split!.left.id, right: h.split!.right.id };
  };

  it("ein neuer Tab im Vordergrund fragt, im Hintergrund nicht", async () => {
    const h = new History(fakeWindow("#page-a"), tabs), g = guard(h);
    g.dirty.add(h.activeID);
    h.openTab(page("b"), { background: true });
    expect([h.tabs.length, g.asked]).toEqual([2, 0]);
    h.openTab(page("c"));
    await g.answer(false);
    expect([h.tabs.length, h.route]).toEqual([2, page("a")]);
    h.openTab(page("c"));
    await g.answer(true);
    expect([h.tabs.length, h.route]).toEqual([3, page("c")]);
  });

  it("der Entwurf der nicht aktiven Hälfte: Schließen, Auflösen, Daneben öffnen, Andocken und ein dritter Tab fragen", async () => {
    const { h, g, right } = split();
    const third = h.openTab(page("t"), { background: true });
    g.dirty.add(right);
    const ways = [() => h.close(right), () => h.closeSplit(), () => h.openBeside(page("c")), () => h.dock({ route: page("d") }, "right"),
      () => h.activate(third), () => h.openTab(), () => h.navigate(page("b"))];
    for (const [i, way] of ways.entries()) {
      way();
      expect(g.asked).toBe(i + 1);
      await g.answer(false);
      expect(h.split).toMatchObject({ left: { route: page("a") }, right: { id: right, route: page("b") }, active: "left" });
    }
    h.openBeside(page("c"));
    await g.answer(true);
    expect(h.split?.right.route).toEqual(page("c"));
    h.close(right);
    await g.answer(true);
    expect(h.tabs.some((t) => t.id === right)).toBe(false);
  });

  it("was den Entwurf stehen lässt, fragt nicht: Hälfte wechseln, in der anderen navigieren, Seiten tauschen, die andere schließen", () => {
    const { h, g, left, right } = split();
    g.dirty.add(right);
    h.navigate(page("c"));
    h.activate(right);
    h.dock({ tab: right }, "left");
    h.closeSplit();
    h.close(left);
    expect([g.asked, h.activeID, h.tabs.length]).toEqual([0, right, 1]);
  });

  it("rückt nach dem Schließen ein dritter Tab nach, fragt auch der Entwurf der anderen Hälfte", async () => {
    const { h, g, left, right } = split();
    h.activate(right);
    h.openTab(page("t"), { background: true });
    g.dirty.add(left);
    h.close(right);
    await g.answer(false);
    expect(h.split?.active).toBe("right");
  });

  it("eine späte Antwort trifft nur die Ansicht, aus der sie kam", async () => {
    const { h, g, left, right } = split();
    g.dirty.add(left);
    h.navigate(page("c"));
    h.activate(right); // während noch gespeichert wird
    await g.answer(true);
    expect(h.split).toMatchObject({ left: { route: page("a") }, right: { route: page("b") }, active: "right" });
  });

  it("zeigt die andere Hälfte bei der Antwort längst etwas anderes, bleibt sie, wie sie ist", async () => {
    const { h, g, left, right } = split();
    g.dirty.add(right);
    for (const way of [() => h.openBeside(page("c")), () => h.close(right)]) {
      way(); // fragt, dann wird gespeichert
      g.dirty.clear();
      h.activate(right);
      h.navigate(page("d" + g.asked));
      h.activate(left);
      g.dirty.add(right); // ein neuer Entwurf in der neuen Ansicht
      await g.answer(true);
      expect(h.split).toMatchObject({ left: { route: page("a") }, right: { id: right, route: page("d" + g.asked) }, active: "left" });
    }
  });

  it("ein Entwurf mit Tab zählt für seinen Tab, nicht für die aktive Hälfte", async () => {
    const o = owner({ active: () => true, tab: () => "x" });
    off = registerDraft(o);
    expect(dirtyDraft(["y"])).toBeUndefined();
    expect(dirtyDraft(["y", "x"])).toBe(o);
    const ask = vi.fn(async () => "cancel" as const);
    expect(await confirmLeave(undefined, ask, ["y"])).toBe(true);
    expect(await confirmLeave(undefined, ask, ["x"])).toBe(false);
  });
});
