// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const script = readFileSync(new URL("../main/assets/bridge.js", import.meta.url), "utf8");

// Use the bundled script. Simulate the WebView, the calls on the other side and the media it supplies.
function page(mediaDevices) {
  const sent = [], events = [];
  const port = { postMessage: (json) => sent.push(JSON.parse(json)) };
  const window = { basedShellPort: port };
  window.top = window;
  const navigator = { mediaDevices, userActivation: { isActive: false } };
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
  const timers = new Map();
  runInNewContext(script, {
    setTimeout: (run, ms) => { timers.set(run, ms); return run; },
    clearTimeout: (id) => timers.delete(id),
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
  const call = (target, name, ...values) => port.onmessage({ data: JSON.stringify({ call: 1, target, name, values }) });
  return { field, events, sent, answer, navigator, window, call, timers };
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

test("A voice note with a stalled microphone fails and releases a late stream, then can retry", async () => {
  let grant, stopped = 0;
  const stream = { getTracks: () => [{ stop: () => stopped++ }], getAudioTracks: () => [{ readyState: "live" }] };
  const { navigator, window, timers, call } = page({ getUserMedia: () => new Promise((resolve) => { grant = resolve; }) });
  let result;
  // PhoneBar dispatches to PhoneCapture synchronously. A rejected request opens its microphone error sheet.
  window.basedBars = { speak() {
    void navigator.mediaDevices.getUserMedia({ audio: true }).then(() => { result = "live"; }, () => { result = "failed"; });
  } };
  await call("bars", "speak", "voice");
  for (const [run, ms] of timers) if (ms > 0 && ms < 15000) run();
  await setImmediate();
  assert.equal(result, "failed");
  grant(stream);
  await setImmediate();
  assert.equal(stopped, 1);
  await call("bars", "speak", "voice");
  grant(stream);
  await setImmediate();
  assert.equal(result, "live");
  assert.equal(stopped, 1);
  assert.equal(timers.size, 0);
});

test("An unavailable microphone fails immediately, other media requests have no note timeout", async () => {
  const { navigator, window, timers, call } = page({ getUserMedia: async () => { throw new Error("busy"); } });
  let result;
  window.basedBars = { speak() { result = navigator.mediaDevices.getUserMedia({ audio: true }); } };
  await call("bars", "speak", "voice");
  await assert.rejects(result, /busy/);
  assert.equal(timers.size, 0);
  const camera = navigator.mediaDevices.getUserMedia({ video: true });
  assert.equal(timers.size, 0);
  await assert.rejects(camera, /busy/);
});

test("A muted or ended microphone does not start an empty note", async () => {
  for (const track of [{ muted: true }, { readyState: "ended" }]) {
    let stopped = 0, result;
    const { navigator, window, timers, call } = page({ getUserMedia: async () => ({
      getTracks: () => [{ stop: () => stopped++ }], getAudioTracks: () => [track],
    }) });
    window.basedBars = { speak() { result = navigator.mediaDevices.getUserMedia({ audio: true }); } };
    await call("bars", "speak", "voice");
    await assert.rejects(result, /Microphone unavailable/);
    assert.equal(stopped, 1);
    assert.equal(timers.size, 0);
  }
});

test("A late Stop cannot stop the next answer in the same chat or another chat", async () => {
  const { window, sent, call } = page();
  const stopped = [];
  let seat;
  window.basedScreens = { from(part, id, action) { if (id === seat && action === "stop") stopped.push(id); } };
  const part = (part, model) => {
    void window.webkit.messageHandlers.basedBars.postMessage({ op: "part", part, model });
    return sent.pop().body.model;
  };
  const chat = (id, running) => {
    seat = id;
    return part("chat", { seat, field: { draft: { id }, running } }).field.run;
  };
  const turns = (id) => part("turns", { order: [id] });
  const first = chat("a", true);
  turns("a/1");
  chat("a", false);
  const second = chat("a", true);
  turns("a/2");
  await call("seated", "", "chat", "a", "stop", first, "a/1");
  assert.deepEqual(stopped, []);
  await call("seated", "", "chat", "a", "stop", first, "a/2");
  assert.deepEqual(stopped, []);
  assert.notEqual(first, second);
  assert.equal(chat("a", true), second);
  await call("seated", "", "chat", "a", "stop", second, "a/2");
  assert.deepEqual(stopped, ["a"]);
  // A queued message can start without an intermediate idle picture.
  turns("a/3");
  await call("seated", "", "chat", "a", "stop", second, "a/2");
  const third = chat("b", true);
  turns("b/1");
  await call("seated", "", "chat", "a", "stop", second, "a/3");
  await call("seated", "", "chat", "b", "stop", third, "b/1");
  assert.deepEqual(stopped, ["a", "b"]);
  // An older shell supplies only the seat.
  await call("seated", "", "chat", "b", "stop");
  assert.deepEqual(stopped, ["a", "b", "b"]);
});
