// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../main/assets/bridge.js", import.meta.url), "utf8");

// Use the bundled script. Only the WebView, document picker and selected file streams are simulated.
function page() {
  const sent = [], events = [];
  const port = { postMessage: (json) => sent.push(JSON.parse(json)) };
  const window = { basedShellPort: port };
  window.top = window;
  const navigator = { userActivation: { isActive: false } };
  class Input extends EventTarget {
    type = "file";
    multiple = true;
    accept = "text/plain";
    click() { events.push("native"); }
  }
  class Transfer {
    files = [];
    items = { add: (file) => this.files.push(file) };
  }
  runInNewContext(script, {
    window, navigator, HTMLInputElement: Input, HTMLAnchorElement: class {}, DataTransfer: Transfer,
    document: new EventTarget(), Event, File, matchMedia: () => ({ matches: true }),
    fetch: async (at) => new Response(at, { status: at === "/missing" ? 404 : 200 }),
  });
  assert.equal(sent.shift().to, "hello");
  const field = new Input();
  for (const kind of ["input", "change", "cancel"]) field.addEventListener(kind, () => events.push(kind));
  async function answer(...names) {
    const request = sent.shift();
    assert.equal(request.to, "pick");
    const value = names.map((name) => ({ name, type: "text/plain", at: "/" + name }));
    await port.onmessage({ data: JSON.stringify({ reply: request.id, value }) });
    await setImmediate();
  }
  return { field, events, sent, answer, navigator };
}

test("A second tap on the same field cannot cancel the pending choice", async () => {
  const { field, sent, events, answer } = page();
  field.click();
  field.click();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { accept: "text/plain", multiple: "true" });
  await answer("notes", "outline");
  assert.deepEqual(events, ["input", "change"]);
  assert.deepEqual(field.files.map((file) => file.name), ["notes", "outline"]);
  assert.equal(await field.files[1].text(), "/outline");
});

test("Cancel and a failed stream leave the field available for another choice", async () => {
  const { field, events, answer } = page();
  field.click();
  await answer();
  field.click();
  await answer("part", "missing");
  assert.deepEqual(events, ["cancel", "cancel"]);
  assert.equal(field.files, undefined);
  field.click();
  await answer("retry");
  assert.deepEqual(events, ["cancel", "cancel", "input", "change"]);
});

test("An active WebView tap uses its own chooser", () => {
  const { field, events, navigator, sent } = page();
  navigator.userActivation.isActive = true;
  field.click();
  assert.deepEqual(events, ["native"]);
  assert.equal(sent.length, 0);
});
