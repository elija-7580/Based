// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Was iOS von einer Fläche des Webs abliest und was ein Tipp dort bewirkt (Funde von Astra Pro, 26.12.2026).
import { registerSystemMenu } from "@based/ui/native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mirrorHandlers, numberText, readMirror, without, type PanelItem, type Pressed } from "./nativeMirror.js";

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

it("ein Formular, das in der Fläche aufgeht, sagt, wo es beginnt (F129)", () => {
  const form = `<section role="form" class="based-form"><header><h2>Edit attendees</h2></header><ul><li><strong>a@b.at</strong></li></ul>
    <label for="w">Attendee email</label><input id="w" type="email"><label for="z">Note</label><input id="z"><button>Save</button></section>`;
  const view = read(`<h2>Details</h2><p>Started today</p>${form}<h2>Notes</h2><p>Nothing yet</p>`);
  expect(view.sections.map((s) => [s.title, !!s.form])).toEqual([["Details", false], ["Edit attendees", true], ["Notes", false]]);
  expect(itemsOf(view).filter((x) => "focus" in x && x.focus).map((x) => x.label)).toEqual(["Attendee email"]);
  // Als eigenes Blatt regelt es das selbst.
  document.body.innerHTML = form;
  const sheet = readMirror($(".based-form"), pressed)!;
  expect(sheet.sections.some((s) => s.form) || itemsOf(sheet).some((x) => "focus" in x)).toBe(false);
});

it("was in einem Knopf nebeneinander steht, klebt im Namen nicht zusammen", () => {
  const view = read(`<button style="display:flex"><span>#131</span><span>Export button</span></button>
    <button><div>Design</div><div>3 pages</div></button><button style="display:flex"><span>Sort</span><span>: Name</span></button><button><span>Un</span><b>do</b></button>`);
  expect(itemsOf(view).map((x) => x.label)).toEqual(["#131 Export button", "Design 3 pages", "Sort: Name", "Undo"]);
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

it("was gesperrt ist, steht nicht zur Wahl und lässt sich nicht setzen", () => {
  const view = read(`<label for="s">Plan</label><select id="s"><option value="a">A</option><option value="b" disabled>B</option><optgroup label="Old" disabled><option value="c">C</option></optgroup><option value="d">D</option></select>
    <div role="radiogroup" aria-label="Size of the cards in this list"><button role="radio" aria-checked="true">Small</button><button role="radio" aria-checked="false" disabled>Large</button></div>`);
  const plan = named(view, "Plan"), labels = (x: PanelItem) => ("choices" in x ? x.choices.map((c) => c.label) : []);
  expect(labels(plan)).toEqual(["A", "D"]);
  for (const id of ["b", "c"]) { on.set(plan.id, id); expect($<HTMLSelectElement>("#s").value).toBe("a"); }
  on.set(plan.id, "d");
  expect($<HTMLSelectElement>("#s").value).toBe("d");
  expect(labels(named(view, "Size of the cards in this list"))).toEqual(["Small"]);
});

it("zweimal dieselbe Marke bleibt an", () => {
  const view = read(`<div class="dbui-option-choices" role="group" aria-label="Options"><button aria-pressed="false" id="n">News</button><button aria-pressed="false">Tips</button></div>`), chips = itemsOf(view)[0]!;
  const news = $("#n"), did = clicks();
  news.addEventListener("click", () => news.setAttribute("aria-pressed", String(news.getAttribute("aria-pressed") !== "true")));
  const id = chips.kind === "chips" ? chips.choices[0]!.id : "";
  on.set(chips.id, id, true);
  on.set(chips.id, id, true);
  expect(did).toEqual(["News"]);
  on.set(chips.id, id, false);
  expect(news.getAttribute("aria-pressed")).toBe("false");
});

it("ein Feld in seiner Beschriftung fehlt nicht", () => {
  const view = read(`<label class="field"><span>Integration token</span><span><input type="password" id="t"><button>Check</button></span></label>
    <label class="field"><span>Pages (optional)</span><textarea id="p"></textarea></label><label><input type="checkbox" id="c"> Copy files</label>
    <label>Cover <select id="v"><option>None</option><option>Photo</option></select></label>`);
  expect(itemsOf(view).map((x) => [x.kind, x.label])).toEqual([["text", "Integration token"], ["button", "Check"], ["text", "Pages (optional)"], ["toggle", "Copy files"], ["pick", "Cover"]]);
  on.set(named(view, "Integration token").id, "ntn_1");
  expect($<HTMLInputElement>("#t").value).toBe("ntn_1");
});

it("Tag und Uhrzeit sind die Räder von iOS, auch in den Feldern von Based", () => {
  const view = read(`<label for="a">Day</label><input id="a" data-field="date" inputmode="numeric" placeholder="YYYY-MM-DD" value="2026-12-26"><label for="b">Time</label><input id="b" data-field="time" value="09:00">
    <label for="c">Reminder</label><input id="c" type="time"><label for="d">Due</label><input id="d" type="date" required min="2026-12-27">`);
  expect(named(view, "Day")).toMatchObject({ kind: "date", value: "2026-12-26" });
  expect(named(view, "Time")).toMatchObject({ kind: "time", value: "09:00" });
  expect(named(view, "Reminder")).toMatchObject({ kind: "time", value: "" });
  // Ein Tag, der sein muss, lässt sich nicht entfernen, und vor dem ersten erlaubten gibt es keinen.
  expect(named(view, "Due")).toMatchObject({ kind: "date", value: "", min: "2026-12-27" });
  expect(named(view, "Due")).not.toHaveProperty("none");
  on.set(named(view, "Time").id, "14:35");
  expect($<HTMLInputElement>("#b").value).toBe("14:35");
  // Eine Uhrzeit, die fehlen darf, lässt sich wieder entfernen.
  expect(named(view, "Reminder")).toHaveProperty("none");
  on.set(named(view, "Reminder").id, "08:00");
  expect($<HTMLInputElement>("#c").value).toBe("08:00");
  on.set(named(view, "Reminder").id, "");
  expect($<HTMLInputElement>("#c").value).toBe("");
});

it("eine Zahl mit Komma kommt an, eine halbe löscht nicht, was dasteht", () => {
  const view = read(`<label for="a">Hours</label><input id="a" type="number" step="any" value="2">`), set = (value: string) => { on.set(named(view, "Hours").id, value); return $<HTMLInputElement>("#a").value; };
  expect(["1", "1,", "1,5", "-", "", "3."].map(set)).toEqual(["1", "1", "1.5", "1.5", "", "3"]);
});

it("eine Zahl mit Punkt und Komma kommt ganz an; was keine ist, speichert nicht die alte", () => {
  expect(["1.234,56", "1,234.56", "1.234.567", "1 234,5", "1’234.50", "-0,5", "1.234,", "12,"].map(numberText)).toEqual(["1234.56", "1234.56", "1234567", "1234.5", "1234.50", "-0.5", "1234", "12"]);
  const view = read(`<label for="a">Cost</label><input id="a" type="number" step="any" value="2">`), id = named(view, "Cost").id, entered = vi.fn();
  $("#a").addEventListener("keydown", entered);
  on.set(id, "1.234,56");
  expect($<HTMLInputElement>("#a").value).toBe("1234.56");
  on.submit(id, "12 pcs");
  expect(entered).not.toHaveBeenCalled();
  on.submit(id, "7,5");
  expect($<HTMLInputElement>("#a").value).toBe("7.5");
  expect(entered).toHaveBeenCalled();
});

it("eine Wahl, die es nicht mehr gibt, ändert nichts", () => {
  const view = read(`<label for="a">Model</label><select id="a"><option value="one">One</option><option value="two">Two</option></select>`), id = named(view, "Model").id;
  $("#a").lastElementChild!.remove();
  on.set(id, "two");
  expect($<HTMLSelectElement>("#a").value).toBe("one");
});

it("eine Zeile trägt den Ton, den ihre Fläche nennt", () => {
  const view = read(`<ul><li class="astryx-list-item"><button><span data-native-tone="sun"><svg data-icon="settings"></svg></span>Account</button></li><li class="astryx-list-item"><button><span><svg data-icon="settings"></svg></span>Plain</button></li></ul>`);
  const lead = (label: string) => { const item = named(view, label); return item.kind === "row" ? item.row.lead : undefined; };
  expect(lead("Account")).toMatchObject({ tone: "sun" });
  expect(lead("Plain")).toEqual({ symbol: "gearshape" });
});

it("Code behält seine Einrückung", () => {
  const view = read(`<div class="bx2-editor"><div class="bx2-t-code" data-editable-id="1">    if (a) {\n    }\n</div><div class="bx2-t-text" data-editable-id="2"> Then </div><div class="bx2-t-code" data-editable-id="3">  </div></div>`);
  expect(itemsOf(view)[0]).toMatchObject({ kind: "blocks", blocks: [{ kind: "code", text: "    if (a) {\n    }\n" }, { kind: "text", text: "Then" }] });
});

it("eine Taste ist kein Name", () => {
  const view = read(`<button title="Search"><svg></svg><kbd>⌘K</kbd></button><button aria-label="Close"><kbd>Esc</kbd></button><button><span class="sr-only">Add page</span></button>`);
  expect(itemsOf(view).map((x) => x.label)).toEqual(["Search", "Close", "Add page"]);
});

it("ein gesperrter Befehl eines Projekts steht nicht zur Wahl", () => {
  const html = `<div class="portfolio-row"><span class="portfolio-name"><button>Website</button></span><button aria-haspopup="menu" id="more" aria-label="More">…</button></div>`;
  read(html);
  registerSystemMenu($("#more"), () => [{ label: "Open", run: () => {} }, { label: "Rename", run: () => {} }, { label: "Archive", disabled: true, run: () => {} }]);
  expect(actions(named(again(), "Website")).map((a) => a.label)).toEqual(["Rename"]);
});

it("die Tage der Agenda gehen mit einem zweiten Tipp wieder zu", () => {
  const view = read(`<ol class="agenda-strip"><li><span class="t-meta">Today</span><button>26</button></li><li data-active><span class="t-meta">Sun</span><button>27</button></li></ol>`), did = clicks();
  expect(view.tabs).toMatchObject({ free: true, choices: [{ label: "Today" }, { label: "Sun 27", on: true }] });
  on.set(view.tabs!.id, view.tabs!.choices[1]!.id);
  expect(did).toEqual(["27"]);
});

it("eine ausgeblendete Tabellenzeile kommt nicht mit ihrem Namen zurück (R2-012)", () => {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) { return (this.closest("[hidden]") ? [] : [{}]) as unknown as DOMRectList; });
  document.body.innerHTML = `<main><table><thead><tr><th>Name</th><th>Role</th></tr></thead><tbody><tr><td>Ada</td><td hidden>Owner</td></tr><tr hidden style="display: none"><td>Bob</td><td>Guest</td></tr></tbody></table></main>`;
  document.querySelector<HTMLElement>("td[hidden]")!.style.display = "none";
  expect(itemsOf(again()).map((x) => x.kind === "row" && [x.row.title, x.row.detail])).toEqual([["Ada", ""]]);
});

it("ein beschriftetes Häkchen in einer Tabelle bleibt ein Schalter, das zum Wählen der Zeile nicht (R2-011)", () => {
  const view = read(`<table><tbody><tr><td><input type="checkbox" aria-label="Select row">Ada</td><td><label><input type="checkbox" id="on"> Active</label></td></tr></tbody></table>`);
  expect(itemsOf(view).filter((x) => x.kind === "toggle").map((x) => x.label)).toEqual(["Active"]);
  on.set(named(view, "Active").id, true);
  expect($<HTMLInputElement>("#on").checked).toBe(true);
});

it("was hinter einem Vorhang liegt, nimmt keinen Tipp mehr an (B3-034)", () => {
  const view = read(`<div id="under"><button>Remove</button></div>`), did = clicks();
  $("#under").setAttribute("aria-hidden", "true");
  on.press(named(view, "Remove").id);
  expect(did).toEqual([]);
});

it("eine gesperrte Antwort, die gerade gilt, und ein Tag nur zum Lesen sind gesperrt (B3-035)", () => {
  const view = read(`<label>Role <select><option value="a" disabled selected>Owner</option><option value="b">Guest</option></select></label><label>Day <input type="date" readonly value="2026-12-27"></label>`);
  expect(named(view, "Role")).toMatchObject({ choices: [{ label: "Owner", disabled: true }, { label: "Guest" }] });
  expect(named(view, "Day")).toMatchObject({ kind: "date", disabled: true });
});

it("ein Name über dem Feld steht nicht noch einmal darin (Astra F155)", () => {
  const view = read(`<label for="a">New comment</label><textarea id="a"></textarea><label for="b">Mail</label><input id="b" placeholder="name@example.com"><input aria-label="Name">`);
  expect(named(view, "New comment")).toMatchObject({ kind: "text", named: true, placeholder: "" });
  expect(named(view, "Mail")).toMatchObject({ named: true, placeholder: "name@example.com" });
});

it("die Reiter von Coding stehen einzeln wie die der anderen Bereiche (Astra F138)", () => {
  const view = read(`<div class="coding-actions coding-tabs"><div class="based-switcher"><div role="radiogroup" aria-label="View"><button role="radio" aria-checked="true">Sessions</button><button role="radio" aria-checked="false">Setup</button></div></div></div>`);
  expect(view.tabs?.choices.map((x) => [x.label, x.on === true])).toEqual([["Sessions", true], ["Setup", false]]);
  expect(itemsOf(view)).toEqual([]);
});
