// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { pdfTextNode } from "../src/drive-tools.js";
import { pdf, PdfTimeout } from "../src/pdf.js";

function pdfOf(...contents: string[]): Uint8Array {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${contents.map((_, i) => `${4 + 2 * i} 0 R`).join(" ")}] /Count ${contents.length} /MediaBox [0 0 595 842] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...contents.flatMap((c, i) => [`<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`, `<< /Length ${c.length} >>\nstream\n${c}\nendstream`])];
  const parts = ["%PDF-1.4\n"], offsets: number[] = [];
  let at = parts[0]!.length;
  objs.forEach((o, i) => { offsets.push(at); const p = `${i + 1} 0 obj\n${o}\nendobj\n`; parts.push(p); at += p.length; });
  parts.push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF`);
  return new TextEncoder().encode(parts.join(""));
}
const words = (s: string) => `BT /F1 12 Tf 20 800 Td (${s}) Tj ET`;

it("reads the wanted pages of a PDF, several at a time", async () => {
  const bytes = pdfOf(words("First page"), words("Second page"), words("Third page"));
  expect(await pdfTextNode(bytes, 2, 5)).toEqual({ pages: ["Second page", "Third page"], pageCount: 3 });
  expect(bytes.length).toBeGreaterThan(0); // der Aufrufer behält seine Bytes
  const all = await Promise.all([1, 2, 3, 1, 2].map((n) => pdfTextNode(bytes, n, 1)));
  expect(all.map((r) => r.pages[0])).toEqual(["First page", "Second page", "Third page", "First page", "Second page"]);
  await expect(pdfTextNode(new TextEncoder().encode("not a pdf"), 1, 1)).rejects.toThrow();
}, 20_000);

it("a very long page neither holds up the server nor runs past the limit", async () => {
  // Fast machines finish half a million operations before the timeout. Keep the deadline unchanged.
  const bytes = pdfOf((words("a") + "\n").repeat(1_000_000));
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 20);
  try { await expect(pdf(bytes, { read: "text", from: 1, pages: 1 }, 1500)).rejects.toThrow(PdfTimeout); } finally { clearInterval(timer); }
  expect(ticks).toBeGreaterThan(20);
}, 20_000);
