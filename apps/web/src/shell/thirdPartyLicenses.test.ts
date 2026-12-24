// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { collectLicenses, renderLicenses } from "../../scripts/third-party-licenses.js";

const list = collectLicenses();

it("nennt Pakete der Web-App und des Servers mit ihrem Lizenztext, eigene Pakete nicht", () => {
  const names = list.map((p) => p.name);
  for (const name of ["react", "yjs", "katex", "imapflow", "nodemailer", "playwright-core"]) expect(names).toContain(name);
  expect(names.filter((n) => n.startsWith("@based/"))).toEqual([]);
  expect(list.find((p) => p.name === "react")!.text).toMatch(/Permission is hereby granted/);
});

it("jedes Paket hat eine Lizenz, und keine ist mit AGPL-3.0-or-later unvereinbar", () => {
  const allowed = /MIT|ISC|BSD|Apache-2\.0|OFL-1\.1|MPL-2\.0|Unlicense|CC0|CC-BY-4\.0|Python-2\.0|BlueOak|WTFPL|Zlib|LGPL|see source/i;
  expect(list.filter((p) => !allowed.test(p.license) && !/^SEE LICENSE IN/i.test(p.license)).map((p) => `${p.name}: ${p.license}`)).toEqual([]);
  // Ohne Angabe im Paket: von Hand geprüft. Kommt ein neues dazu, erst seine Lizenz ansehen.
  expect(list.filter((p) => /^see /i.test(p.license)).map((p) => p.name).sort()).toEqual(["flatbuffers", "khroma"]);
});

it("auch Pakete ohne eigene Lizenzdatei bekommen einen Text", () => {
  expect(list.filter((p) => p.text.length < 80).map((p) => p.name)).toEqual([]);
});

it("die Datei enthält Name, Version, Lizenz und Text", () => {
  const text = renderLicenses([{ name: "example", version: "1.2.3", license: "MIT", source: "https://example.org", text: "Copyright Example" }]);
  expect(text).toMatch(/example 1\.2\.3\nLicense: MIT\nhttps:\/\/example\.org\n\nCopyright Example/);
});
