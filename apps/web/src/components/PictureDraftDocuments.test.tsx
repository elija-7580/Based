// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { DOCUMENT_MARK, sendMainTurn } from "../chat/sendMainTurn.js";
import { mount } from "../shell/testDom.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { Composer } from "./Composer.js";
import { PictureDraft } from "./PictureDraft.js";

// jsdom lacks the browser worker and Blob.arrayBuffer. Keep PDF parsing real.
vi.mock("../drive/pdfjs.js", () => ({ pdfjs: () => import("pdfjs-dist/legacy/build/pdf.mjs") }));

function documentFile(name: string, content: string) {
  return Object.assign(new File([content], name), { arrayBuffer: async () => new TextEncoder().encode(content).buffer });
}

// Both pages paint the same raster of printed lines. Only one has a text layer.
// ASCIIHex keeps byte offsets identical to string offsets throughout the PDF.
function pdf(scan: boolean) {
  const pixels = ("ff".repeat(128 * 6) + ("ff".repeat(12) + "00".repeat(104) + "ff".repeat(12)).repeat(2)).repeat(16) + ">";
  const paint = "q 256 0 0 256 0 0 cm /Scan Do Q" + (scan ? "" : "\nBT /F1 14 Tf 10 270 Td (Order code 7342) Tj ET");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 256 300] /Contents 4 0 R "
      + "/Resources << /XObject << /Scan 5 0 R >> /Font << /F1 6 0 R >> >> >>",
    `<< /Length ${paint.length} >>\nstream\n${paint}\nendstream`,
    "<< /Type /XObject /Subtype /Image /Width 128 /Height 128 /ColorSpace /DeviceGray /BitsPerComponent 8 "
      + `/Filter /ASCIIHexDecode /Length ${pixels.length} >>\nstream\n${pixels}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const start = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(start).padStart(10, "0") + " 00000 n \n";
  });
  const size = objects.length + 1;
  const xref = `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`;
  return documentFile(scan ? "scan.pdf" : "order.pdf", body + xref);
}

it("paints a raster image with no text layer in the scan fixture", async () => {
  const { getDocument, OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(await pdf(true).arrayBuffer()) });
  try {
    const page = await (await task.promise).getPage(1);
    expect((await page.getOperatorList()).fnArray).toContain(OPS.paintImageXObject);
    expect((await page.getTextContent()).items).toEqual([]);
  } finally { await task.destroy(); }
});

it("keeps the caption and PDF through rejected drops, pastes and a failed send, then delivers once", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() }));
  const client = { agents: async <T,>(action: AgentAction) => await host.handle(action) as T };
  const submit = vi.fn(async (body: string) => { await sendMainTurn(client, body); })
    .mockRejectedValueOnce(new Error("Server offline"));
  const pictures = new PictureDraft();
  const view = mount(<Composer pictures={pictures} pictureRecipient="main" showDetails={false} onSubmit={submit} />);
  const field = view.host.querySelector("textarea")!;
  const transfer = (type: "paste" | "drop", files: File[]) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, type === "paste" ? "clipboardData" : "dataTransfer", { value: { files } });
    flushSync(() => field.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  };
  try {
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Find the order");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const order = pdf(false);
    expect(order.size).toBeGreaterThan(33_000);
    expect(order.size).toBeLessThan(34_000);
    view.press("Attach");
    const picker = view.host.querySelector<HTMLInputElement>('input[accept*=".pdf"]')!;
    Object.defineProperty(picker, "files", { value: [order] });
    flushSync(() => picker.dispatchEvent(new Event("change", { bubbles: true })));
    await vi.waitFor(() => expect(view.button("Preview order.pdf")).toBeTruthy(), { timeout: 5000 });
    view.press("Preview order.pdf");
    expect(view.text()).toContain("Order code 7342");

    transfer("drop", [pdf(true), documentFile("broken.pdf", "%PDF-1.4\ninvalid")]);
    transfer("paste", [new File(["x".repeat(33_000)], "unknown.xyz")]);
    await vi.waitFor(() => expect(view.host.querySelectorAll('[role="alert"]')).toHaveLength(3));
    const alerts = Array.from(view.host.querySelectorAll('[role="alert"]'), el => el.closest(".attachment-row")?.textContent);
    expect(alerts).toEqual([
      expect.stringMatching(/scan\.pdf.*text recognition/),
      expect.stringMatching(/broken\.pdf.*Cannot read this PDF/),
      expect.stringMatching(/unknown\.xyz.*Unsupported file type.*PDF, TXT, CSV, Markdown/),
    ]);
    for (const name of ["broken.pdf", "unknown.xyz", "scan.pdf"]) {
      expect(field.value).toBe("Find the order");
      expect(view.text()).toContain("Order code 7342");
      expect(view.button("Send")!.disabled).toBe(true);
      flushSync(() => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      expect(submit).not.toHaveBeenCalled();
      view.press("Remove " + name);
    }
    view.press("Send");
    await vi.waitFor(() => expect(view.text()).toContain("Server offline"));
    expect(field.value).toBe("Find the order");
    expect(view.text()).toContain("Order code 7342");
    expect(host.agents.runs()).toHaveLength(0);
    view.press("Send");
    await vi.waitFor(() => expect(field.value).toBe(""));
    expect(view.text()).not.toContain("order.pdf");
    const body = "Find the order" + DOCUMENT_MARK + JSON.stringify({ name: "order.pdf", text: "Order code 7342" });
    expect(submit.mock.calls).toEqual([[body], [body]]);
    expect(host.agents.runs()).toMatchObject([{ data: { foreign: true, instructions: body } }]);
  } finally { view.unmount(); host.dispose(); }
});
