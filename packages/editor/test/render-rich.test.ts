// @vitest-environment jsdom
// BSD-400: renderRich ändert beim Tippen nur den Text der vorhandenen Knoten (gleicher Aufbau), sonst baut es neu.
import { describe, expect, it } from "vitest";
import type { RichText } from "@based/core";
import { offsetOf, pointAt, renderRich, selectionIn, setSelectionIn, typedLink } from "../src/blocks/dom.js";

const fresh = (text: RichText) => {
  const el = document.createElement("div");
  renderRich(el, text);
  return el.innerHTML;
};

describe("renderRich", () => {
  it("gleicher Aufbau: Textknoten bleiben dieselben, Ergebnis wie neu gezeichnet", () => {
    const el = document.createElement("div");
    const a: RichText = [{ t: "Hello " }, { t: "bold", m: { b: true } }, { t: " tail" }];
    renderRich(el, a);
    const nodes = [...el.childNodes];
    const b: RichText = [{ t: "Hello " }, { t: "bold", m: { b: true } }, { t: " tail!" }];
    renderRich(el, b);
    expect([...el.childNodes]).toEqual(nodes);
    expect(el.childNodes[2]).toBe(nodes[2]);
    expect(el.innerHTML).toBe(fresh(b));
  });

  it("anderer Aufbau (neue Auszeichnung, leer, Zeilenumbruch): neu gezeichnet und richtig", () => {
    const el = document.createElement("div");
    renderRich(el, "plain");
    const first = el.firstChild;
    const marked: RichText = [{ t: "pl" }, { t: "ain", m: { i: true } }];
    renderRich(el, marked);
    expect(el.firstChild).not.toBe(first);
    expect(el.innerHTML).toBe(fresh(marked));
    renderRich(el, "");
    expect(el.innerHTML).toBe("<br>");
    renderRich(el, "a\n");
    expect(el.innerHTML).toBe(fresh("a\n"));
  });

  it("Klassen zählen zum Aufbau: andere Farbe wird nicht nur als Text übernommen", () => {
    const el = document.createElement("div");
    renderRich(el, [{ t: "x", m: { color: "red" } }]);
    const blue: RichText = [{ t: "x", m: { color: "blue" } }];
    renderRich(el, blue);
    expect(el.innerHTML).toBe(fresh(blue));
  });
});

describe("Stellen neben einer Erwähnung", () => {
  const mention = { t: "Plan", m: {}, mention: { page: { _0: "p1" } } };
  it("am Feld selbst gemessen: vorn bleibt vorn, dahinter ist dahinter", () => {
    const el = document.body.appendChild(document.createElement("div"));
    renderRich(el, [mention, { t: " done" }] as RichText, { pageTitle: () => "A much longer title" });
    for (const at of [0, 4, 5, 9]) {
      const p = pointAt(el, at);
      expect(offsetOf(el, p.node, p.offset)).toBe(at);
    }
    setSelectionIn(el, 0, 4);
    expect(selectionIn(el)).toEqual({ from: 0, to: 4, backward: false });
    // in der Erwähnung zählt ihre Länge im Text, nicht der angezeigte Titel
    const atom = el.querySelector("[data-atom]")!;
    expect([offsetOf(el, atom, 0), offsetOf(el, atom, 2)]).toEqual([0, 4]);
    renderRich(el, [{ t: "see " }, mention] as RichText);
    expect(offsetOf(el, el, 1)).toBe(4);
    expect(offsetOf(el, el, 2)).toBe(8);
  });
});

describe("Links im Text", () => {
  const link = (href: string) => {
    const el = document.createElement("div");
    renderRich(el, [{ t: "x", m: { link: href } }]);
    return el.querySelector("a")!;
  };
  it("nach außen in ein neues Fenster, in die App ohne; nur bekannte Adressarten", () => {
    expect(link("https://example.com/a").target).toBe("_blank");
    expect(link("#page-1").target).toBe("");
    expect(link("vbscript:x").getAttribute("href")).toBe("#");
  });
  it("getippte Adressen bekommen ihr Schema", () => {
    expect(["example.com", "ada@example.com", "https://a.b", "mailto:x@y.z", "#page-1", "localhost:3000", " "].map(typedLink))
      .toEqual(["https://example.com", "mailto:ada@example.com", "https://a.b", "mailto:x@y.z", "#page-1", "https://localhost:3000", ""]);
  });
});
