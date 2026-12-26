// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Runs before the workspace, only in its own page. It gives the web part the same two ports it has on the iPhone and
// answers what the app asks. `pages: false`: pages with text stay in the workspace, this shell has no field for them yet.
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
  const run = async ({ target, name, values }) => {
    if (target === "safe") {
      ["top", "right", "bottom", "left"].forEach((side, i) => document.documentElement.style.setProperty("--safe-" + side, values[i] + "px"));
      return true;
    }
    if (target === "screens") return window.basedScreens?.act(...values);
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
  window.basedShell = { screens: true, pages: false };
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
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (!save(this)) click.call(this); };
  document.addEventListener("click", (event) => { if (event.isTrusted && save(event.target.closest?.("a[download]"))) event.preventDefault(); }, true);
  post({ id: ++count, to: "hello", body: {} });
})();
