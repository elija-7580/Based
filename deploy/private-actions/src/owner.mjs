// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
const { document, window } = globalThis;
const get = id => document.getElementById(id);
const queue = get("queue");
let session, timer, ceremony;
get("site").textContent = window.location.host;
function clear() {
  for (const field of document.querySelectorAll("input,textarea")) field.value = "";
}
function lock() {
  clear();
  clearTimeout(timer);
  ceremony?.abort();
  if (session) void api("/logout", {}).catch(() => {});
  session = undefined;
  queue.replaceChildren();
  get("login").hidden = false;
  get("desk").hidden = true;
  get("notice").textContent = "";
}
window.addEventListener("pagehide", lock);
async function api(path, data, key = session) {
  const response = await fetch(path, { method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
    referrerPolicy: "no-referrer", headers: { "Content-Type": "application/json", ...(key && { Authorization: "Bearer " + key }) },
    body: JSON.stringify(data), signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error();
  return response.json();
}
async function passkey(purpose, action, key) {
  const controller = new AbortController();
  ceremony?.abort();
  ceremony = controller;
  const input = { purpose };
  if (action) {
    const bytes = new TextEncoder().encode(JSON.stringify(action));
    try {
      const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
      input.binding = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,"0")).join("");
    } finally { bytes.fill(0); }
  }
  const { ticket, options } = await api("/options", input, key);
  const { PublicKeyCredential, navigator } = window;
  const signal = controller.signal;
  signal.throwIfAborted();
  const credential = purpose === "register"
    ? await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options), signal })
    : await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options), signal });
  signal.throwIfAborted();
  return { ticket, response: credential.toJSON() };
}
function node(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
function button(label, act) {
  const el = node("button", label);
  el.onclick = act;
  return el;
}
function card(job) {
  const el = node("article", "");
  el.append(node("small", job.agent + " · " + job.status + " · " + job.scope), node("h2", job.title),
    node("code", job.destination), node("code", job.operation), node("small", job.action + " · " + job.id));
  if (job.status !== "pending") return el;
  el.append(node("p", "Expires at " + new Date(job.expires).toLocaleTimeString() +
    (job.destination.startsWith("SSH ") ? ". The key authorizes this command." : ". Values go to this destination.")));
  const inputs = new Map();
  for (const slot of job.slots) {
    const vault = slot.from === "vault";
    const label = node("label", slot.label + " (" + slot.key + ")" + (vault ? " · Leave empty to use vault" : " · Required"));
    const multiline = slot.key === "identity";
    const field = document.createElement(multiline ? "textarea" : "input");
    if (!multiline) field.type = "password";
    field.autocomplete = "off";
    field.spellcheck = false;
    field.autocapitalize = "off";
    field.maxLength = 65536;
    field.required = !vault;
    label.append(field);
    inputs.set(slot.key, field);
    el.append(label);
  }
  function approve(standing) {
    const manual = [];
    for (const [key, field] of inputs) {
      if (!field.reportValidity()) return;
      if (field.value) manual.push({ key, value: field.value });
    }
    if (standing && manual.length) {
      get("notice").textContent = "Manual values can only be used once.";
      return;
    }
    if (standing && !window.confirm("Allow up to " + job.repeatLimit + " repeats within " + job.grantMinutes + " minutes for " + job.agent + " on " + job.scope + "?")) return;
    void update({ op: "approve", id: job.id, standing, manual });
  }
  el.append(button("Approve once", () => approve(false)), button("Deny", () => update({ op: "deny", id: job.id })));
  if (job.standing) el.append(button("Allow repeats · " + job.grantMinutes + " min", () => approve(true)));
  return el;
}
async function update(message) {
  const current = session;
  clear();
  queue.replaceChildren();
  get("refresh").disabled = true;
  get("notice").textContent = "Checking requests…";
  try {
    if (message?.op === "approve") {
      const proof = await passkey("approve", message, current);
      if (session !== current) return;
      await api("/owner", { ...message, proof }, current);
    } else if (message) await api("/owner", message, current);
    if (message?.op === "stop") {
      lock();
      get("notice").textContent = "Stopped until the service restarts. Check any action already sent.";
      return;
    }
    if (session !== current) return;
    const { jobs, grants, history = [], stopped } = await api("/owner", { op: "state" }, current);
    if (session !== current) return;
    const items = [];
    get("stop").disabled = !!stopped;
    if (stopped) items.push(node("p", "Private actions stopped until restart."));
    if (grants.length) items.push(node("h2", "Allowed repeats"));
    for (const grant of grants) {
      const el = node("article", grant.agent + " · " + grant.scope + " · " + grant.action);
      el.append(node("p", grant.remaining + " remaining until " + new Date(grant.expires).toLocaleString()));
      el.append(button("Revoke", () => update({ op: "revoke", agent: grant.agent, scope: grant.scope, action: grant.action })));
      items.push(el);
    }
    items.push(node("h2", "Requests"));
    if (!jobs.length) items.push(node("p", "No recent requests."));
    items.push(...jobs.map(card));
    if (history.length) {
      const log = node("details", "");
      log.append(node("summary", "Recent activity"));
      for (const event of history) log.append(node("p", [new Date(event.at).toLocaleString(), event.event, event.agent,
        event.scope, event.action, event.request].filter(Boolean).join(" · ")));
      items.push(log);
    }
    queue.replaceChildren(...items);
    get("notice").textContent = "";
  } catch {
    if (session === current) get("notice").textContent = "Could not confirm. Refresh to check the status or lock and sign in again.";
  } finally {
    if (message?.manual) message.manual.length = 0;
    get("refresh").disabled = false;
  }
}
get("refresh").onclick = () => update();
get("lock").onclick = lock;
get("stop").onclick = () => {
  if (window.confirm("Cancel all pending actions, revoke repeats and stop the service until restart? Actions already sent cannot be undone.")) {
    void update({ op: "stop" });
  }
};
async function unlock(register) {
  const key = register ? get("key").value : undefined;
  clear();
  get("pair").disabled = get("unlock").disabled = true;
  try {
    if (register && key.length !== 43) throw new Error();
    const proof = await passkey(register ? "register" : "login", undefined, key);
    const result = await api("/verify", proof);
    if (ceremony.signal.aborted) return;
    session = result.session;
    timer = setTimeout(lock, 600000);
    get("enroll").open = false;
    get("login").hidden = true;
    get("desk").hidden = false;
    await update();
  } catch {
    get("notice").textContent = "Could not unlock. Check passkey support or your pairing code and try again.";
  } finally { get("pair").disabled = get("unlock").disabled = false; }
}
get("unlock").onclick = () => unlock(false);
get("pair").onclick = () => unlock(true);
