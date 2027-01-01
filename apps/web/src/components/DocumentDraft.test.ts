// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, vi } from "vitest";
import { MemoryPersistence, WorkspaceStore, writeZip } from "@based/core";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { sendMainTurn } from "../chat/sendMainTurn.js";
import { DocumentDraft, readDocument } from "./DocumentDraft.js";

// Use PDF.js's Node build for actual text extraction without a browser worker.
vi.mock("../drive/pdfjs.js", () => ({ pdfjs: () => import("pdfjs-dist/legacy/build/pdf.mjs") }));

test("33 KB CSV reaches the main agent as foreign text with no automatic memory", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "doc", persistence: new MemoryPersistence() }));
  const client = { agents: async <T>(a: AgentAction) => await host.handle(a) as T };
  try {
    const draft = new DocumentDraft();
    const csv = "a,b,c,1234\n".repeat(3000);
    await draft.add(new File([csv], "items.csv"), "main");
    expect(draft.snapshot().files[0]?.text).toBe(csv);
    await expect(draft.send("/remember", "main", vi.fn())).rejects.toThrow("commands");
    await expect(draft.send("Read", "other", vi.fn())).rejects.toThrow("Recipient");
    await draft.send("Read", "main", () => false);
    await draft.send("Read", "main", async body => {
      const run = await sendMainTurn(client, body);
      expect(run.data.foreign).toBe(true);
      expect(run.data.keepDecisions).toBeFalsy();
      expect(run.data.instructions).toContain(JSON.stringify(csv));
    });
    expect(draft.snapshot().files).toHaveLength(0);
  } finally { host.dispose(); }
});

test("handles PDF text and rejects unsupported, binary or excessive content explicitly", async () => {
  const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
    + "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n"
    + "4 0 obj<</Length 52>>stream\nBT /F1 28 Tf 72 740 Td (Unique code 73) Tj ET       \nendstream endobj\n"
    + "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
  await expect(readDocument(new File([pdf], "test.pdf"))).resolves.toBe("Unique code 73");
  await expect(readDocument(new File([pdf.replace("Unique code 73", " ".repeat(14))], "scan.pdf"))).rejects.toThrow("text recognition");
  await expect(readDocument(new File(["x"], "test.doc"))).rejects.toThrow("PDF");
  await expect(readDocument(new File(["a\0b"], "test.txt"))).rejects.toThrow("readable");
  await expect(readDocument(new File(["a".repeat(80001)], "test.md"))).rejects.toThrow("80,000");
});

test("reads only text from Office archives, and rejects broken and image-only files", async () => {
  const read = (name: string, parts: Record<string, string>) => {
    const bytes = writeZip(Object.entries(parts).map(([path, text]) => ({ path, data: new TextEncoder().encode(text) })));
    return readDocument(new File([new Uint8Array(bytes)], name));
  };
  await expect(read("notes.docx", { "word/document.xml": "<w:p><w:r><w:t>Note 42</w:t></w:r></w:p>" })).resolves.toBe("Note 42");
  await expect(read("show.pptx", { "ppt/slides/slide1.xml": "<a:p><a:r><a:t>First 23</a:t></a:r></a:p>" })).resolves.toContain("First 23");
  await expect(read("chart.pptx", { "ppt/slides/slide1.xml": "<p:pic/>" })).rejects.toThrow("readable text");
  await expect(read("grid.xlsx", {
    "xl/workbook.xml": '<sheet name="Test" r:id="r1" state="hidden"/>',
    "xl/_rels/workbook.xml.rels": '<Relationship Id="r1" Target="worksheets/sheet1.xml"/>',
    "xl/worksheets/sheet1.xml": '<row><c t="inlineStr"><is><t>Cell 15</t></is></c></row>',
  })).resolves.toContain("Sheet “Test” (hidden)\nCell 15");
  await expect(readDocument(new File(["bad"], "broken.docx"))).rejects.toThrow("damaged");
});

test("counts JSON and source together, keeps the other file when replacing, never sends a partial batch", async () => {
  const draft = new DocumentDraft(), send = vi.fn(() => false);
  const json = JSON.stringify({ fixture: "X".repeat(33_000) });
  const code = "x".repeat(80_000 - json.length);
  await Promise.all([draft.add(new File([json], "sample.json"), "test"), draft.add(new File([code + "x"], "main.ts"), "test")]);
  expect(draft.snapshot().files[1]?.error).toContain("80,000");
  await draft.send("Please read", "test", send);
  expect(send).not.toHaveBeenCalled();
  await draft.add(new File([code], "main.ts"), "test", draft.snapshot().files[1]);
  await draft.send("Please read", "test", send);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(JSON.stringify({ name: "main.ts", text: code })));
  expect(draft.snapshot().files.map(file => file.text)).toEqual([json, code]);
});

test("removing a pending file cancels delivery even after the read resolves", async () => {
  const draft = new DocumentDraft();
  const reading = draft.add(new File(["Hello"], "a.txt"), "main");
  draft.clear();
  await reading;
  expect(draft.snapshot()).toEqual({ files: [], busy: false, sending: false });
});

test("a failed replacement keeps the original and blocks delivery until the error is resolved", async () => {
  const draft = new DocumentDraft(), send = vi.fn();
  await draft.add(new File(["x".repeat(79_999)], "original.txt"), "main");
  const original = draft.snapshot().files[0]!;
  const broken = new File(["x"], "unreadable.md");
  vi.spyOn(broken, "arrayBuffer").mockRejectedValue(new Error("offline"));
  await Promise.all([draft.add(broken, "main", original), draft.add(new File(["ok"], "extra.csv"), "main")]);
  const [kept, error, extra] = draft.snapshot().files;
  expect(kept).toBe(original);
  expect(error).toMatchObject({ name: "unreadable.md", error: expect.stringContaining("Cannot read") });
  expect(extra?.error).toContain("80,000");
  await draft.send("Read", "main", send);
  expect(send).not.toHaveBeenCalled();
  draft.remove(error!);
  draft.remove(extra!);
  await draft.send("Read", "main", send);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"name":"original.txt"'));
});

test.each([["note.txt", 12], ["sheet.xlsx", 8]] as const)("checks the byte limit before reading %s", async (name, mb) => {
  const file = new File(["Text"], name);
  const read = vi.spyOn(file, "arrayBuffer");
  Object.defineProperty(file, "size", { value: mb * 1024 * 1024 + 1 });
  await expect(readDocument(file)).rejects.toThrow("up to " + mb + " MB");
  expect(read).not.toHaveBeenCalled();
});

test("an image-only PDF cannot silently replace a readable attachment", async () => {
  // Eight rows of monochrome pixels form a letter A. No text operators or fonts.
  const page = "q 160 0 0 160 20 20 cm /Scan Do Q";
  const pixels = "E7C39999819999FF>";
  const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
    + "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</XObject<</Scan 5 0 R>>>>>>endobj\n"
    + `4 0 obj<</Length ${page.length}>>stream\n${page}\nendstream\nendobj\n`
    + "5 0 obj<</Type/XObject/Subtype/Image/Width 8/Height 8/ColorSpace/DeviceGray/BitsPerComponent 1"
    + `/Filter/ASCIIHexDecode/Length ${pixels.length}>>stream\n${pixels}\nendstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF`;
  const draft = new DocumentDraft(), send = vi.fn();
  await draft.add(new File(["Original"], "notes.txt"), "main");
  const original = draft.snapshot().files[0]!;
  await draft.add(new File([pdf], "scan.pdf"), "main", original);
  expect(draft.snapshot().files[0]).toBe(original);
  expect(draft.snapshot().files[1]).toMatchObject({ name: "scan.pdf", error: expect.stringContaining("text recognition") });
  await draft.send("Keep the caption", "main", send);
  expect(send).not.toHaveBeenCalled();
});
