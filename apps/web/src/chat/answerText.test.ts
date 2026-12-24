// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { fenceClosed, imageSource, isBareAddress, looksLikeAmount, objectOfHref, prepareAnswer, ROW_SCHEME, shortAddress, splitFences, svgForImage } from "./answerText.js";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("Formeln und Beträge", () => {
  it("lässt Beträge in Ruhe", () => {
    expect(prepareAnswer("Tickets cost $5 and $10.")).toBe("Tickets cost $5 and $10.");
    expect(prepareAnswer("Between $20-$30 a night.")).toBe("Between $20-$30 a night.");
  });
  it("maskiert einen Betrag, den die Regeln des Parsers als Formel läsen", () => {
    expect(prepareAnswer("Pay $5 for tickets and 7$ for food.")).toBe("Pay \\$5 for tickets and 7\\$ for food.");
    expect(prepareAnswer("Tickets cost $5 and $10, or $5 for adults and 7$ for kids.")).toBe("Tickets cost $5 and $10, or \\$5 for adults and 7\\$ for kids.");
    expect(prepareAnswer("From $x$ to $5 per unit and 6$ total.")).toBe("From $x$ to \\$5 per unit and 6\\$ total.");
    expect(looksLikeAmount("5 for tickets and 7")).toBe(true);
    expect(looksLikeAmount("3 \\text{ apples}")).toBe(false);
    expect(looksLikeAmount("2x")).toBe(false);
  });
  it("lässt echte Formeln stehen", () => {
    expect(prepareAnswer("Then $x^2 + y^2 = z^2$ holds, and $2x$ too.")).toBe("Then $x^2 + y^2 = z^2$ holds, and $2x$ too.");
    expect(prepareAnswer("$$\nE = mc^2\n$$")).toBe("$$\nE = mc^2\n$$");
    expect(prepareAnswer("$$E = mc^2$$")).toBe("$$E = mc^2$$");
  });
  it("übersetzt \\(…\\) und \\[…\\]", () => {
    expect(prepareAnswer("With \\(a^2\\) and \\( x \\).")).toBe("With $a^2$ and $x$.");
    expect(prepareAnswer("So:\n\\[\n\\frac{a}{b}\n\\]\nDone.")).toBe("So:\n\n\n$$\n\\frac{a}{b}\n$$\n\n\nDone.");
    expect(prepareAnswer("So \\[E = mc^2\\] holds.")).toBe("So \n\n$$\nE = mc^2\n$$\n\n holds.");
  });
  it("hält maskierte Klammern nicht für Formeln", () => {
    expect(prepareAnswer("See \\[1\\] and \\(optional\\) and \\[not a link\\].")).toBe("See \\[1\\] and \\(optional\\) and \\[not a link\\].");
  });
  it("setzt $$…$$ mitten im Satz als eigenen Block ab", () => {
    expect(prepareAnswer("We get $$a = b$$ here.")).toBe("We get\n\n$$\na = b\n$$\n\nhere.");
  });
  it("behält den Einzug in einem Listenpunkt", () => {
    expect(prepareAnswer("- Energy: \\[E = mc^2\\]")).toBe("- Energy: \n\n  $$\n  E = mc^2\n  $$\n\n");
  });
  it("Code bleibt Code", () => {
    const code = "```sh\necho \"$5 and $10\" \\(x^2\\) $a$\n```\n";
    expect(prepareAnswer(code)).toBe(code);
    expect(prepareAnswer("Use `\\(x^2\\)` or `$5 for a and 6$`.")).toBe("Use `\\(x^2\\)` or `$5 for a and 6$`.");
    expect(prepareAnswer("~~~\n[A](based://page/" + ID + ")\n~~~")).toBe("~~~\n[A](based://page/" + ID + ")\n~~~");
    expect(splitFences("a\n```\nb\n```\nc").map((p) => p.code)).toEqual([false, true, false]);
    expect(splitFences("a\n```mermaid\ngraph TD").map((p) => p.code)).toEqual([false, true]);
  });
});

describe("Links", () => {
  it("kürzt nackte Adressen", () => {
    expect(shortAddress("https://www.example.com/docs/guide/intro?x=1")).toBe("example.com/docs…");
    expect(shortAddress("https://example.com/")).toBe("example.com");
    expect(shortAddress("https://example.com/docs")).toBe("example.com/docs");
    expect(shortAddress("https://example.com/#top")).toBe("example.com…");
    expect(shortAddress("https://example.com/a-very-long-first-segment-of-the-path/x")).toBe("example.com/a-very-long-first-segmen…");
    expect(shortAddress("mailto:anna@example.com")).toBe("anna@example.com");
    expect(shortAddress("not a url")).toBe("not a url");
  });
  it("erkennt, ob der Linktext nur die Adresse ist", () => {
    expect(isBareAddress("https://example.com/a", "https://example.com/a")).toBe(true);
    expect(isBareAddress("example.com/a", "https://example.com/a/")).toBe(true);
    expect(isBareAddress("the guide", "https://example.com/a")).toBe(false);
  });
  it("findet das Ding hinter einer Adresse", () => {
    expect(objectOfHref("based://person/c1")).toEqual({ type: "person", id: "c1" });
    expect(objectOfHref("#page-" + ID)).toEqual({ type: "page", id: ID });
    expect(objectOfHref(ROW_SCHEME + "based://task/" + ID)).toEqual({ type: "task", id: ID });
    expect(objectOfHref("https://example.com")).toBeUndefined();
    expect(objectOfHref("#")).toBeUndefined();
  });
  it("macht aus nackten Based-Adressen Links", () => {
    expect(prepareAnswer("See based://person/c1.")).toBe("See [based://person/c1](based://person/c1).");
    expect(prepareAnswer("See [Anna](based://person/c1).")).toBe("See [Anna](based://person/c1).");
  });
});

describe("allein stehende Links", () => {
  const link = `[Roadmap](based://page/${ID})`;
  const row = `[Roadmap](${ROW_SCHEME}based://page/${ID})`;
  it("Absatz und Listenpunkt werden Zeilen", () => {
    expect(prepareAnswer(`Here:\n\n${link}\n\nDone.`)).toBe(`Here:\n\n${row}\n\nDone.`);
    expect(prepareAnswer(`- ${link}\n- text\n- [Anna](based://person/c1)`)).toBe(`- ${row}\n- text\n- [Anna](${ROW_SCHEME}based://person/c1)`);
    expect(prepareAnswer(`1. ${link}`)).toBe(`1. ${row}`);
    expect(prepareAnswer(`${link}\n[Anna](based://person/c1)`)).toBe(`${row}\n[Anna](${ROW_SCHEME}based://person/c1)`);
  });
  it("im Satz bleibt es eine Erwähnung", () => {
    expect(prepareAnswer(`Open ${link} now.`)).toBe(`Open ${link} now.`);
    expect(prepareAnswer(`${link} is the plan.`)).toBe(`${link} is the plan.`);
    expect(prepareAnswer(`- ${link} first`)).toBe(`- ${link} first`);
    expect(prepareAnswer(`- ${link}\n  continues here`)).toBe(`- ${link}\n  continues here`);
    expect(prepareAnswer(`${link}\nand more`)).toBe(`${link}\nand more`);
  });
  it("fremde Links und Aufgabenkästchen bleiben", () => {
    expect(prepareAnswer("[Docs](https://example.com)")).toBe("[Docs](https://example.com)");
    expect(prepareAnswer(`- [ ] ${link}`)).toBe(`- [ ] ${link}`);
  });
  it("hält beim Streamen zurück, was noch nicht feststeht", () => {
    expect(prepareAnswer(`Here:\n\n${link}`, true)).toBe("Here:\n");
    expect(prepareAnswer(`Here:\n\n${link}\n`, true)).toBe("Here:\n");
    expect(prepareAnswer(`Here:\n\n${link} is`, true)).toBe(`Here:\n\n${link} is`);
    expect(prepareAnswer(`Here:\n\n${link}\n\nNext`, true)).toBe(`Here:\n\n${row}\n\nNext`);
    expect(prepareAnswer(`- ${link}`, true)).toBe("");
    expect(prepareAnswer(`- a\n- ${link}\n- b`, true)).toBe(`- a\n- ${row}\n- b`);
    expect(prepareAnswer(`Here:\n\n${link}`, false)).toBe(`Here:\n\n${row}`);
  });
});

describe("Codeblöcke, Bilder, SVG", () => {
  it("weiß, ob ein Zaun schon geschlossen ist", () => {
    expect(fenceClosed("x\n```mermaid\ngraph TD\nA-->B\n```\n", "graph TD\nA-->B")).toBe(true);
    expect(fenceClosed("x\n```mermaid\ngraph TD\nA-->B", "graph TD\nA-->B")).toBe(false);
    expect(fenceClosed("x\n```mermaid\ngraph TD\nA-->B\n", "graph TD\nA-->B")).toBe(false);
  });
  it("ordnet Bildquellen ein", () => {
    expect(imageSource("data:image/png;base64,iVBORw0KGgo=", "based-asset:").kind).toBe("data");
    expect(prepareAnswer("![Dot](data:image/png;base64,iVBORw0KGgo=)")).toBe("![Dot](based-data:image/png;base64,iVBORw0KGgo=)");
    expect(imageSource("based-data:image/png;base64,iVBORw0KGgo=", "based-asset:")).toEqual({ kind: "data", src: "data:image/png;base64,iVBORw0KGgo=" });
    expect(prepareAnswer("![x](data:image/svg+xml;base64,PHN2Zz4=)")).toBe("![x](data:image/svg+xml;base64,PHN2Zz4=)");
    expect(imageSource("data:image/svg+xml;base64,PHN2Zz4=", "based-asset:").kind).toBe("other");
    expect(imageSource("data:text/html;base64,PHN2Zz4=", "based-asset:").kind).toBe("other");
    expect(imageSource("based-asset:abc", "based-asset:")).toEqual({ kind: "asset", src: "based-asset:abc" });
    expect(imageSource("https://www.example.com/a.png", "based-asset:")).toEqual({ kind: "remote", src: "https://www.example.com/a.png", host: "example.com" });
    expect(imageSource("javascript:alert(1)", "based-asset:").kind).toBe("other");
  });
  it("ergänzt den Namensraum eines SVG", () => {
    expect(svgForImage("<svg viewBox='0 0 1 1'><circle r='1'/></svg>")).toBe("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox='0 0 1 1'><circle r='1'/></svg>");
    const ok = "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r='1'/></svg>";
    expect(svgForImage(ok)).toBe(ok);
  });
});
