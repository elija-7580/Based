// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Was iOS von einer Fläche des Webs abliest und was ein Tipp dort bewirkt (Funde von Astra Pro, 26.12.2026).
import { registerSystemMenu } from "@based/ui/native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mirrorHandlers, readMirror, without, type PanelItem, type Pressed } from "./nativeMirror.js";

// jsdom misst nichts: Alles gilt als gezeichnet.
beforeEach(() => { vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); });
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

const pressed: Pressed = new Map(), on = mirrorHandlers(pressed);
const again = (apart?: string) => readMirror(document.querySelector("main")!, pressed, apart)!;
const read = (html: string, apart?: string) => { document.body.innerHTML = `<main>${html}</main>`; return again(apart); };
const itemsOf = (view: ReturnType<typeof read>) => view.sections.flatMap((s) => s.items);
const named = (view: ReturnType<typeof read>, label: string) => itemsOf(view).find((x) => x.label === label)!;
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const clicks = () => { const did: string[] = []; for (const b of document.querySelectorAll("button")) b.addEventListener("click", () => did.push(b.textContent!)); return did; };
const actions = (x: PanelItem) => (x.kind === "row" ? x.row.actions ?? [] : []);

it("ein Tipp auf eine Tabellenzeile öffnet sie und löscht nie", () => {
  const view = read(`<table><tbody>
    <tr><td><button>Notes.pdf</button></td><td>1 MB</td><td><button>Delete</button></td></tr>
    <tr><td>Plain.txt</td><td><button>Delete</button></td></tr></tbody></table>`);
  const did = clicks(), file = named(view, "Notes.pdf"), plain = named(view, "Plain.txt");
  on.tap(file.id);
  expect(did).toEqual(["Notes.pdf"]);
  // Ohne Ziel führt die Zeile nirgends hin; „Delete“ steht als eigene Handlung daran.
  expect(plain).not.toHaveProperty("tap");
  on.tap(plain.id);
  expect(did).toEqual(["Notes.pdf"]);
  expect(actions(plain).map((a) => a.label)).toEqual(["Delete"]);
  on.action(plain.id, actions(plain)[0]!.id);
  expect(did).toEqual(["Notes.pdf", "Delete"]);
});

it("eine Handlung aus dem Menü einer Zeile bleibt dieselbe, wenn sich das Menü verschiebt", () => {
  const done: string[] = [], entry = (label: string) => ({ label, run: () => { done.push(label); } });
  let entries = [entry("Rename"), entry("Delete #1")];
  const view = read(`<ul><li><button>Desk</button><button aria-label="More" aria-haspopup="menu" id="more">…</button></li></ul>`);
  registerSystemMenu($("#more"), () => entries);
  const row = named(again(), "Desk"), id = (label: string) => actions(row).find((a) => a.label === label)!.id;
  expect(itemsOf(view)).toHaveLength(1);
  entries = [entry("Pin"), entry("Rename"), entry("Delete #1")];
  on.action(row.id, id("Rename"));
  on.action(row.id, id("Delete #1"));
  expect(done).toEqual(["Rename", "Delete #1"]);
  // Ist der Eintrag weg, geschieht nichts, auch nicht das, was jetzt dort steht.
  entries = [entry("Pin")];
  on.action(row.id, id("Rename"));
  expect(done).toHaveLength(2);
});

it("mehrere Antworten bleiben mehrere", () => {
  const view = read(`<label for="a">Tags</label><select id="a" multiple><option value="x" selected>X</option><option value="y">Y</option><option value="z" selected>Z</option></select>`);
  const tags = named(view, "Tags");
  expect(tags).toMatchObject({ kind: "chips", choices: [{ id: "x", on: true }, { id: "y" }, { id: "z", on: true }] });
  const changed = vi.fn(), chosen = () => [...$<HTMLSelectElement>("#a").selectedOptions].map((o) => o.value);
  $("#a").addEventListener("change", changed);
  on.set(tags.id, "y", true);
  expect(chosen()).toEqual(["x", "y", "z"]);
  on.set(tags.id, "x", false);
  expect(chosen()).toEqual(["y", "z"]);
  on.set(tags.id, "y", true);
  expect(changed).toHaveBeenCalledTimes(2);
});

it("was nur zu lesen ist, wird kein Feld und ändert sich nicht", () => {
  const view = read(`<label for="s">Server</label><input id="s" readonly value="https://dav.example"><label for="n">Notes</label><textarea id="n" readonly>Fixed</textarea>`);
  expect(named(view, "Server")).toMatchObject({ kind: "info", value: "https://dav.example" });
  expect(named(view, "Notes")).toMatchObject({ kind: "info", value: "Fixed" });
  on.set(named(view, "Server").id, "https://other.example");
  on.submit(named(view, "Notes").id, "Other");
  expect($<HTMLInputElement>("#s").value + $<HTMLTextAreaElement>("#n").value).toBe("https://dav.exampleFixed");
});

it("ein gefülltes Passwort sagt, dass es da ist, und nie, was es ist", () => {
  const view = read(`<label for="p">Password</label><input id="p" type="password" value="hunter2"><label for="q">New password</label><input id="q" type="password">`);
  expect(named(view, "Password")).toMatchObject({ keys: "secret", value: "", filled: true });
  expect(named(view, "New password")).not.toHaveProperty("filled");
  expect(JSON.stringify(view)).not.toContain("hunter2");
});

it("jedes Suchfeld hört nur auf seine eigene Eingabe", () => {
  const view = read(`<label for="a">Search pages</label><input id="a" type="search"><label for="b">Search people</label><input id="b" type="search">`);
  on.search("Anna", view.search!.id);
  expect([$<HTMLInputElement>("#a").value, $<HTMLInputElement>("#b").value]).toEqual(["Anna", ""]);
  // Eine ältere Hülle nennt keins: Dann gilt das, das gezeigt wird.
  on.search("Ben");
  expect($<HTMLInputElement>("#a").value).toBe("Ben");
  const stale = view.search!.id;
  $("#a").replaceWith(Object.assign(document.createElement("input"), { id: "a", type: "search" }));
  again();
  on.search("Carla", stale);
  expect($<HTMLInputElement>("#a").value).toBe("");
});

it("ein Tag ohne Uhrzeit bekommt eine", () => {
  const view = read(`<label for="d">When</label><input id="d" type="datetime-local"><label for="e">Day</label><input id="e" type="date">`), when = $<HTMLInputElement>("#d");
  on.set(named(view, "When").id, "2026-12-26");
  expect(when.value).toBe("2026-12-26T09:00");
  on.set(named(view, "When").id, "2026-12-27 14:30");
  expect(when.value).toBe("2026-12-27T14:30");
  on.set(named(view, "When").id, "");
  expect(when.value).toBe("");
  on.set(named(view, "Day").id, "2026-12-26");
  expect($<HTMLInputElement>("#e").value).toBe("2026-12-26");
});

it("Return speichert, was im Feld stand, auch wenn die letzte Taste noch unterwegs ist", () => {
  const view = read(`<label for="b">Budget</label><input id="b" value="2">`), input = $<HTMLInputElement>("#b");
  let saved = "";
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") saved = input.value; });
  on.submit(named(view, "Budget").id, "20");
  expect(saved).toBe("20");
  on.submit(named(view, "Budget").id);
  expect(saved).toBe("20");
});

it("die Werte eines Filters stehen einmal da, auch wenn vor ihnen etwas anderes liegt", () => {
  const view = read(`<div class="dbui-filter-row"><button>Channel</button>
    <div class="dbui-option-choices" aria-label="Any of"><span>Any of</span><button aria-pressed="true">Newsletter</button><button aria-pressed="false">Instagram</button></div>
    <button class="dbui-icon-btn" aria-label="Delete filter"><svg></svg></button></div>`);
  const chips = itemsOf(view).filter((x) => x.kind === "chips");
  expect(chips).toHaveLength(1);
  expect(chips[0]).toMatchObject({ choices: [{ label: "Newsletter", on: true }, { label: "Instagram" }] });
  expect(itemsOf(view).at(-1)).toMatchObject({ kind: "button", label: "Delete filter" });
});

it("jede Zeile hat ihre eigene Kennung, auch kurzer fetter Text und gleiche Absätze", () => {
  const view = read(`<h2>Report</h2><p><strong>Result</strong></p><p>Done.</p><p>Done.</p><ul><li><strong>Result</strong><strong>Result</strong></li><li><strong>Result</strong></li></ul>`), ids = itemsOf(view).map((x) => x.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(itemsOf(view).filter((x) => x.label === "Done.")).toHaveLength(2);
  for (const x of itemsOf(view)) if (x.kind === "row") expect(x.row.id).toBe(x.id);
});

it("was für sich über dem Schirm steht, kommt in keiner Zeile noch einmal", () => {
  const view = read(`<ul><li><button>Newsletter</button><span class="based-toast">Moved <button>Undo</button></span></li></ul><div class="based-toast"><canvas></canvas>Saved</div>`, ".based-toast");
  expect(JSON.stringify(view)).not.toMatch(/Undo|Moved|Saved/);
  expect(named(view, "Newsletter")).toMatchObject({ kind: "row", tap: true });
});

it("kürzt nur, was die Zeile schon sagt", () => {
  expect(without("Actions for Old plans", "Old plans")).toBe("Actions");
  expect(without("Remove Anna", "Anna")).toBe("Remove");
  expect(without("Move to Trash", "Trash")).toBe("Move to Trash");
  expect(without("Open", "Trash")).toBe("Open");
});
