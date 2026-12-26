// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Suspense } from "react";
import { renderToString } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { part, sidePart } from "./part.js";

const Hello = ({ name }: { name: string }) => <p>Hello {name}</p>;
const html = (node: React.ReactNode) => renderToString(<Suspense fallback={<i>wait</i>}>{node}</Suspense>).replace(/<!--.*?-->/g, "");

test("ein geladener Teil zeichnet sofort, ohne Zwischenbild", async () => {
  const load = vi.fn(() => Promise.resolve(Hello));
  const Part = part(load);
  expect(html(<Part name="a" />)).toContain("wait");
  await Part.preload();
  expect(html(<Part name="b" />)).toBe("<p>Hello b</p>");
  await Part.preload();
  expect(load).toHaveBeenCalledTimes(1);
});

test("ein gescheitertes Laden bleibt beim Vorladen still und wird danach neu versucht", async () => {
  const load = vi.fn(() => Promise.resolve(Hello)).mockRejectedValueOnce(new Error("offline"));
  const Part = part(load);
  await expect(Part.preload()).resolves.toBeUndefined();
  await Part.preload();
  expect(html(<Part name="c" />)).toBe("<p>Hello c</p>");
});

test("ein Dialog zeigt bis zum Laden nichts", async () => {
  const Side = sidePart("Test", () => Promise.resolve(Hello));
  expect(renderToString(<Side name="d" />)).not.toContain("Hello");
  await Side.preload();
  expect(renderToString(<Side name="d" />)).toContain("Hello");
});
