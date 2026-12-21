// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
const { document, window } = globalThis;
const get = id => document.getElementById(id);
const queue = get("queue");
let session, timer;
get("site").textContent = window.location.host;
function clear() {
  for (const field of document.querySelectorAll("input,textarea")) field.value = "";
}
function lock() {
  clear();
  clearTimeout(timer);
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
    referrerPolicy: "no-referrer", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify(data), signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error();
  return response.json();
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
  el.append(node("small", job.agent + " · " + job.status), node("h2", job.title),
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
    if (standing && !window.confirm("Allow this agent to repeat this vault action without asking until revoked or restarted?")) return;
    void update({ op: "approve", id: job.id, standing, manual });
  }
  el.append(button("Approve once", () => approve(false)), button("Deny", () => update({ op: "deny", id: job.id })));
  if (job.standing) el.append(button("Always allow", () => approve(true)));
  return el;
}
async function update(message) {
  const current = session;
  clear();
  queue.replaceChildren();
  get("refresh").disabled = true;
  get("notice").textContent = "Checking requests…";
  try {
    if (message) await api("/owner", message, current);
    if (session !== current) return;
    const { jobs, grants } = await api("/owner", { op: "state" }, current);
    if (session !== current) return;
    const items = [];
    if (grants.length) items.push(node("h2", "Allowed until revoked or restarted"));
    for (const grant of grants) {
      const el = node("article", grant.agent + " · " + grant.action + " ");
      el.append(button("Revoke", () => update({ op: "revoke", ...grant })));
      items.push(el);
    }
    items.push(node("h2", "Requests"));
    if (!jobs.length) items.push(node("p", "No recent requests."));
    items.push(...jobs.map(card));
    queue.replaceChildren(...items);
    get("notice").textContent = "";
  } catch {
    if (session === current) get("notice").textContent = "Could not confirm. Refresh to check the status or lock and sign in again.";
  } finally { get("refresh").disabled = false; }
}
get("refresh").onclick = () => update();
get("lock").onclick = lock;
get("unlock").onclick = async () => {
  const key = get("key").value;
  clear();
  get("unlock").disabled = true;
  try {
    session = (await api("/login", {}, key)).session;
    timer = setTimeout(lock, 600000);
    get("login").hidden = true;
    get("desk").hidden = false;
    await update();
  } catch { get("notice").textContent = "Could not unlock. Check your approval key."; }
  finally { get("unlock").disabled = false; }
};
