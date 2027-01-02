// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../main/assets/bridge.js", import.meta.url), "utf8");

// Use the bundled script. Only the WebView, document picker and selected file streams are simulated.
function page(more = {}) {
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
    ...more,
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
  return { field, events, sent, answer, navigator, port };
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

// The worker itself is tested in ocr-worker.test.mjs. This one says what the test wants it to say.
function scans() {
  const workers = [];
  class Reader {
    asked = [];
    ended = false;
    constructor(at) { this.at = at; workers.push(this); }
    postMessage(at) { this.asked.push(at); }
    terminate() { this.ended = true; }
  }
  const { port, sent } = page({ Worker: Reader });
  let count = 0;
  const read = (at) => { void port.onmessage({ data: JSON.stringify({ call: ++count, target: "read", name: "", values: [at] }) }); };
  const answers = async () => { await setImmediate(); return sent.splice(0).map(({ answer, value }) => [answer, value]); };
  return { workers, read, answers };
}
const PAGE = { angle: 0, lines: [] };

test("The pages of a scan go to one worker, which ends when the scan does", async () => {
  const { workers, read, answers } = scans();
  read("/__picked/1");
  assert.deepEqual(await answers(), []);
  workers[0].onmessage({ data: PAGE });
  assert.deepEqual(await answers(), [[1, PAGE]]);
  read("/__picked/2");
  workers[0].onmessage({ data: PAGE });
  assert.deepEqual(await answers(), [[2, PAGE]]);
  assert.deepEqual([workers.length, workers[0].at, workers[0].asked, workers[0].ended], [1, "/ocr/worker.js", ["/__picked/1", "/__picked/2"], false]);
  read(null);
  assert.deepEqual(await answers(), [[3, null]]);
  assert.equal(workers[0].ended, true);
});

test("Giving up in the middle of a page ends the worker, and its late answer reaches nobody", async () => {
  const { workers, read, answers } = scans();
  read("/__picked/1");
  read(null);
  assert.deepEqual((await answers()).sort(), [[1, null], [2, null]]);
  assert.equal(workers[0].ended, true);
  read("/__picked/2");
  workers[0].onmessage({ data: PAGE });
  assert.deepEqual(await answers(), []);
  workers[1].onmessage({ data: PAGE });
  assert.deepEqual(await answers(), [[3, PAGE]]);
});

test("A page that can't be read and a worker that breaks are answered, and the next page gets a new one", async () => {
  const { workers, read, answers } = scans();
  read("/__picked/1");
  workers[0].onmessage({ data: null });
  assert.deepEqual(await answers(), [[1, null]]);
  read("/__picked/2");
  let kept = true;
  workers[1].onerror({ preventDefault: () => { kept = false; } });
  assert.deepEqual(await answers(), [[2, null]]);
  assert.equal(kept, false);
  read("/__picked/3");
  assert.deepEqual(workers.map((one) => one.ended), [true, true, false]);
});
