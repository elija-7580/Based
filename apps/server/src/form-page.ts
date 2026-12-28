// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Die Seite, die Leute mit dem Link eines Formulars sehen. Alles im HTML ist entschärfter Text aus der Datenbank; das
// Skript liest nur die Felder und schickt sie an dieselbe Adresse. Regeln und Prüfung: form-routes.ts.
import type { PublicForm } from "@based/core";
import { PUBLIC_BRAND, PUBLIC_STYLE, publicPage } from "./public-page.js";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c]!);

const STYLE = String.raw`
.lead{white-space:pre-wrap;overflow-wrap:anywhere;font-size:1rem}
form{margin-top:.5rem}
.q{margin:1.5rem 0 0;border:0;padding:0;min-width:0}
.q label,.q legend{overflow-wrap:anywhere;padding:0}
.q legend{margin-bottom:.15rem}
.q small{color:var(--dim);font-weight:400;font-size:.85rem}
.help{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:.15rem}
textarea{font:inherit;color:inherit;display:block;width:100%;min-height:7rem;margin-top:.4rem;padding:.75rem;border:1px solid var(--line);border-radius:.7rem;background:var(--surface);resize:vertical}
.q .check{display:flex;gap:.65rem;align-items:flex-start;padding:.6rem 0;font-weight:400;font-size:1rem;cursor:pointer}
.check input{flex:none;width:1.25rem;height:1.25rem;min-height:0;margin:.12rem 0 0;accent-color:var(--ink);cursor:pointer}
.sub{font-weight:400}.sub+.sub{margin-top:.75rem;display:block}
[aria-invalid=true]{border-color:var(--bad)}
.err{color:var(--bad);font-weight:500}
:root{--bad:#b3261e}@media(prefers-color-scheme:dark){:root{--bad:#f2a49c}}
.note{margin-top:1.5rem;font-size:.85rem}
#done:focus{outline:none}
`;

const shell = (title: string, body: string, status = 200) => publicPage(String.raw`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<style nonce="__NONCE__">
${PUBLIC_STYLE}${STYLE}</style></head>
<body><main>${PUBLIC_BRAND}
<section>${body}</section></main></body></html>`, status);

/** Kein Formular (mehr) unter dieser Adresse, oder gerade nicht zu lesen. */
export const formNotice = (title: string, message: string, status: number) =>
  shell(title, `<h1>${esc(title)}</h1><p>${esc(message)}</p>`, status);

type Question = PublicForm["questions"][number];

const INPUTS: Record<string, string> = {
  title: 'type="text" maxlength="500"',
  number: 'type="text" inputmode="decimal" maxlength="500"',
  email: 'type="email" autocomplete="email" maxlength="500"',
  url: 'type="url" inputmode="url" placeholder="https://" maxlength="500"',
  phone: 'type="tel" autocomplete="tel" maxlength="500"',
  date: 'type="date"',
};

function question(q: Question, n: number): string {
  const id = `q${n}`;
  const hint = [q.percent ? "In percent" : "", q.description].filter(Boolean).join("\n");
  const help = hint ? `<p class="help" id="${id}-help">${esc(hint)}</p>` : "";
  const err = `<p class="err" id="${id}-err" hidden></p>`;
  const about = `aria-describedby="${hint ? `${id}-help ` : ""}${id}-err"`;
  const name = `${esc(q.name)}${q.required ? " <small>Required</small>" : ""}`;
  const open = (tag: string) => `<${tag} class="q" data-id="${esc(q.id)}" data-type="${esc(q.type)}"${tag === "fieldset" ? ` ${about}` : ""}>`;
  const must = q.required ? ' aria-required="true"' : "";
  if (q.type === "multiSelect") {
    const boxes = (q.options ?? []).map((o) => `<label class="check"><input type="checkbox" value="${esc(o.id)}"><span>${esc(o.name)}</span></label>`).join("");
    return `${open("fieldset")}<legend>${name}</legend>${help}${boxes}${err}</fieldset>`;
  }
  if (q.type === "place") {
    return `${open("fieldset")}<legend>${name}</legend>${help}<label class="sub">Name<input data-part="name" type="text" maxlength="500"></label>`
      + `<label class="sub">Address<input data-part="address" type="text" autocomplete="street-address" maxlength="500"></label>${err}</fieldset>`;
  }
  if (q.type === "checkbox") return `${open("div")}<label class="check"><input id="${id}" type="checkbox"${must} ${about}><span>${name}</span></label>${help}${err}</div>`;
  const label = `<label for="${id}">${name}</label>${help}`;
  if (q.type === "select" || q.type === "status") {
    const options = (q.options ?? []).map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join("");
    return `${open("div")}${label}<select id="${id}"${must} ${about}><option value="">Choose an option</option>${options}</select>${err}</div>`;
  }
  if (q.type === "text") return `${open("div")}${label}<textarea id="${id}" rows="4" maxlength="10000"${must} ${about}></textarea>${err}</div>`;
  return `${open("div")}${label}<input id="${id}" ${INPUTS[q.type] ?? INPUTS.title}${must} ${about}>${err}</div>`;
}

const SCRIPT = String.raw`
"use strict";
const el = id => document.getElementById(id), form = el("form");
const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2,"0")).join("");
let key = newKey(), busy = false;
const questions = [...form.querySelectorAll("[data-id]")];
function answer(q) {
  if (q.dataset.type === "multiSelect") return [...q.querySelectorAll("input:checked")].map(i => i.value);
  if (q.dataset.type === "place") return Object.fromEntries([...q.querySelectorAll("[data-part]")].map(i => [i.dataset.part, i.value]));
  const field = q.querySelector("input,select,textarea");
  return q.dataset.type === "checkbox" ? field.checked : field.value;
}
function show(errors) {
  let first;
  for (const q of questions) {
    const message = errors[q.dataset.id] || "", line = q.querySelector(".err");
    line.textContent = message; line.hidden = !message;
    for (const field of q.querySelectorAll("input,select,textarea")) {
      if (message) field.setAttribute("aria-invalid","true"); else field.removeAttribute("aria-invalid");
    }
    if (message && !first) first = q;
  }
  if (first) { first.querySelector("input,select,textarea").focus({preventScroll:true}); first.scrollIntoView({block:"center"}); }
  return !!first;
}
// A changed answer is no longer the one that was refused.
form.oninput = event => {
  const q = event.target.closest("[data-id]"), line = q.querySelector(".err");
  if (line.hidden) return;
  line.hidden = true; line.textContent = "";
  for (const field of q.querySelectorAll("[aria-invalid]")) field.removeAttribute("aria-invalid");
  if (!form.querySelector("[aria-invalid]")) el("status").textContent = "";
};
form.onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  busy = true; el("submit").disabled = true; el("status").textContent = "";
  let message = "";
  try {
    const answers = {};
    let half;
    for (const q of questions) {
      answers[q.dataset.id] = answer(q);
      // A half-typed date reads as empty: say so instead of sending nothing.
      const field = q.querySelector("input[type=date]");
      if (field && field.validity.badInput) (half ||= {})[q.dataset.id] = "Enter a valid date";
    }
    if (half) { show(half); return; }
    const response = await fetch(location.pathname, {
      method:"POST", redirect:"error", cache:"no-store", credentials:"omit",
      headers:{"Content-Type":"application/json"}, body:JSON.stringify({key,answers})
    });
    const result = await response.json();
    if (response.ok) {
      show({}); el("ask").hidden = true; el("done").hidden = false; el("done").focus(); scrollTo(0,0);
    } else {
      const marked = show(result.errors || {});
      message = result.error || (marked ? "Check the marked answers." : "Your response was not sent. Try again.");
    }
  } catch { message = "Connection interrupted. Your answers are still here. Try again."; }
  finally { el("status").textContent = message; busy = false; el("submit").disabled = false; }
};
el("again").onclick = () => {
  key = newKey(); form.reset(); show({}); el("done").hidden = true; el("ask").hidden = false;
  scrollTo(0,0); form.querySelector("input,select,textarea").focus();
};
`;

export function formPage(form: PublicForm) {
  return shell(form.title, `<div id="ask"><h1>${esc(form.title)}</h1>${form.description ? `<p class="lead">${esc(form.description)}</p>` : ""}
<form id="form" novalidate>${form.questions.map(question).join("\n")}
<button id="submit" type="submit">Submit</button>
<p id="status" role="status"></p>
<p class="note">Your answers go to the owner of this form. Based adds no tracking and does not ask who you are.</p></form>
<noscript><p>Enable JavaScript to send this form.</p></noscript></div>
<div id="done" tabindex="-1" hidden><h1>Response sent</h1><p>Thank you. You can close this page.</p>
<button id="again" type="button">Submit another response</button></div>
<script nonce="__NONCE__">${SCRIPT}</script>`);
}
