// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Runs before the workspace, only in its own page. It gives the web part the same two ports it has on the iPhone and
// answers what the app asks.
(() => {
  const port = window.basedShellPort;
  if (!port || window.top !== window) return;
  delete window.basedShellPort;
  let count = 0;
  const waiting = new Map();
  const post = (message) => port.postMessage(JSON.stringify(message));
  const ask = (to, body) => new Promise((done, fail) => {
    waiting.set(++count, { done, fail });
    post({ id: count, to, body });
  });
  // The app draws the first start above this page. For the camera it stands aside, and the page shows its own (ScanPairing in
  // apps/web/src/screens/Pairing.tsx). Answers once the camera is off again: with the reason, where it could not be used.
  const scan = async (on) => {
    const root = document.documentElement;
    const box = () => document.querySelector(".pairing-scan");
    const camera = () => box()?.querySelector("video");
    const until = async (done, times) => { while (!done() && times-- > 0) await new Promise((next) => setTimeout(next, 150)); };
    const press = () => [...box()?.querySelectorAll("button") ?? []].find((button) => /Scan QR code|Close camera/.test(button.textContent))?.click();
    if (on !== Boolean(camera())) {
      if (on) root.removeAttribute("data-native-start");
      press();
    }
    if (!on) return true;
    await until(camera, 10);
    await until(() => !camera(), Infinity);
    if (document.querySelector(".content.welcome")) root.setAttribute("data-native-start", "");
    return box()?.querySelector("[role=alert]")?.textContent ?? "";
  };
  // Reads the text of a scanned page in a worker of its own (ocr/worker.js). `at` is good for one request. Without it the worker ends,
  // and with it all it holds of the pages. Null: not read, and the next page gets a new worker. Only one page at a time.
  let reader = null, reading = null;
  const say = (lines) => { const done = reading; reading = null; done?.(lines); };
  const close = () => { reader?.terminate(); reader = null; say(null); };
  const read = (at) => new Promise((done) => {
    if (!at || reading) close();
    if (!at) { done(null); return; }
    if (!reader) {
      const mine = reader = new Worker("/ocr/worker.js");
      mine.onmessage = ({ data }) => { if (mine !== reader) return; if (data) say(data); else close(); };
      mine.onerror = (event) => { event.preventDefault(); if (mine === reader) close(); };
    }
    reading = done;
    reader.postMessage(at);
  });
  const run = async ({ target, name, values }) => {
    if (target === "safe") {
      ["top", "right", "bottom", "left"].forEach((side, i) => document.documentElement.style.setProperty("--safe-" + side, values[i] + "px"));
      return true;
    }
    if (target === "screens") return window.basedScreens?.act(...values);
    // Only while what was tapped still stands there. Null: it did not arrive.
    if (target === "seated") return window.basedScreens?.from(...values);
    // A Stop names the recording it was tapped for. Taking the event says that this one really ends.
    if (target === "stop") return !window.dispatchEvent(new CustomEvent("based:recording-stop", { cancelable: true, detail: values[0] }));
    if (target === "scan") return scan(values[0]);
    if (target === "read") return read(values[0]);
    return window.basedBars?.[name]?.(...values);
  };
  port.onmessage = async ({ data }) => {
    const message = JSON.parse(data);
    if (message.event) window.dispatchEvent(new Event(message.event));
    else if (message.call) {
      let value = null;
      try { value = await run(message) ?? null; } catch (error) { console.error(error); }
      post({ answer: message.call, value });
    } else {
      const held = waiting.get(message.reply);
      waiting.delete(message.reply);
      if (message.error) held?.fail(new Error(message.error)); else held?.done(message.value);
    }
  };
  Object.defineProperty(window, "webkit", { value: { messageHandlers: {
    basedBars: { postMessage: (body) => ask("bars", body) },
    basedCapture: { postMessage: (body) => ask("capture", body) },
  } } });
  // The app draws the screens only where the workspace has its phone layout (PHONE_LAYOUT_QUERY in
  // apps/web/src/phone/usePhoneLayout.ts). On a wide window the workspace shows them itself.
  const small = matchMedia("(max-width: 40rem), (pointer: coarse) and (max-width: 60rem) and (max-height: 32rem)");
  window.basedShell = { get screens() { return small.matches; } };
  // A web view has no downloads. What the workspace saves as a file goes to the share sheet.
  const save = (link) => {
    if (!link?.hasAttribute("download") || !link.href.startsWith("blob:")) return false;
    fetch(link.href).then((found) => found.blob()).then((blob) => new Promise((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(ask("file", { name: link.download || "File", type: blob.type, data: String(reader.result).split(",")[1] ?? "" }));
      reader.onerror = fail;
      reader.readAsDataURL(blob);
    })).catch(() => ask("file", { failed: true }));
    return true;
  };
  // A tap on a screen of the app is no gesture for the web view, so it would open no window, no file dialog and no clipboard.
  // The app does it instead.
  const leave = (address) => {
    // A sign-in that has to come back to this page can't: the browser finds nobody at its address.
    if (/[?&]redirect_uri=http(%3A%2F%2F|:\/\/)(127\.0\.0\.1|localhost)/i.test(address)) throw new Error("This sign-in only works on a computer for now.");
    void ask("open", { url: address }).catch(() => {});
  };
  const open = window.open;
  window.open = function (address = "", ...rest) {
    const to = new URL(address || "about:blank", location.href);
    if (/^(https?|mailto|tel):$/.test(to.protocol) && to.origin !== location.origin) { leave(to.href); return null; }
    if (to.href !== "about:blank") return open.call(window, address, ...rest);
    // Reserved for a sign-in whose address comes later.
    const later = { opener: null, closed: false, focus() {}, close() { later.closed = true; }, location: { replace: leave, assign: leave, set href(url) { leave(url); } } };
    return later;
  };
  const pick = HTMLInputElement.prototype.click;
  const choosing = new WeakSet();
  HTMLInputElement.prototype.click = function () {
    // A second request would be refused as busy and send "cancel" to the very field still waiting for its files.
    if (choosing.has(this)) return;
    if (this.type !== "file" || this.disabled || navigator.userActivation?.isActive) { pick.call(this); return; }
    choosing.add(this);
    const cancel = () => { choosing.delete(this); this.dispatchEvent(new Event("cancel", { bubbles: true })); };
    ask("pick", { accept: this.accept, multiple: String(this.multiple) }).then(async (found) => {
      if (!found.length) { cancel(); return; }
      const files = new DataTransfer();
      for (const { at, name, type } of found) {
        const answer = await fetch(at);
        if (!answer.ok) throw new Error("Couldn’t read the file.");
        files.items.add(new File([await answer.blob()], name, { type }));
      }
      this.files = files.files;
      choosing.delete(this);
      for (const kind of ["input", "change"]) this.dispatchEvent(new Event(kind, { bubbles: true }));
    }).catch((error) => { console.error(error); cancel(); });
  };
  if (navigator.clipboard) navigator.clipboard.writeText = async (text) => { if (!await ask("copy", { text: String(text) })) throw new DOMException("Not copied.", "NotAllowedError"); };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (!save(this)) click.call(this); };
  document.addEventListener("click", (event) => { if (event.isTrusted && save(event.target.closest?.("a[download]"))) event.preventDefault(); }, true);
  post({ id: ++count, to: "hello", body: {} });
})();
