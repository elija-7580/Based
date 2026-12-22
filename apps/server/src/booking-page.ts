// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { randomBytes } from "node:crypto";

// Standalone on the restricted share port. No app bundle, cookie, tracking, font or third-party resources.
export function bookingPage() {
  const nonce = randomBytes(18).toString("base64");
  return {
    status: 200,
    headers: {
      "Content-Security-Policy": "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
    html: String.raw`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Choose a time · Based</title>
<style nonce="__NONCE__">
*{box-sizing:border-box}
:root{color-scheme:light dark;--bg:#f1f1ee;--surface:white;--ink:#262622;--dim:#60605a;--line:#dfdfd9;--accent:#e7ce6a}
@media(prefers-color-scheme:dark){:root{--bg:#141414;--surface:#222220;--ink:#f6f6ef;--dim:#bebeb8;--line:#484843}
header svg path[fill="#1F1F1D"]{fill:var(--ink)}header svg path[fill="#55554F"],header svg path[fill="#6A6A64"]{fill:#8d8d86}}
body{margin:0;color:var(--ink);background:var(--bg);font:1rem/1.5 system-ui,-apple-system,sans-serif;padding:clamp(1rem,6vw,5rem) 1rem}
main{max-width:36rem;margin:auto}
header{display:flex;align-items:center;gap:.5rem;font-size:1.16rem;letter-spacing:-.03em;font-weight:650;margin-bottom:1rem}
header svg{width:1.7rem;height:1.7rem}
section{padding:clamp(1.25rem,5vw,2.5rem);background:var(--surface);border-radius:1.5rem}
h1{margin:0 0 .35rem;font-size:clamp(1.5rem,5vw,2rem);line-height:1.2;letter-spacing:-.04em;overflow-wrap:anywhere}
p{margin:.45rem 0 0;color:var(--dim);font-size:.9rem}
label,legend{font-weight:600;font-size:.9rem}form>label,fieldset{display:block;margin-top:1.25rem}
input,select,button,a{font:inherit;color:inherit;border:1px solid var(--line);padding:.75rem;border-radius:.7rem;background:var(--surface)}
input,select,button{display:block;width:100%;min-height:2.9rem;margin-top:.4rem;font-size:1rem;font-weight:400}
select,button,a{cursor:pointer}fieldset{border:0;padding:0;margin-inline:0;min-width:0}
#times{display:grid;grid-template-columns:repeat(auto-fit,minmax(7rem,1fr));gap:.5rem;margin-top:.55rem}
#times label{position:relative}
#times input{position:absolute;inset:0;opacity:0;cursor:pointer;margin:0}
#times span{display:block;text-align:center;padding:.8rem .3rem;border:1px solid var(--line);border-radius:.7rem;font-variant-numeric:tabular-nums;font-weight:500}
#times input:checked+span,button,a{background:var(--ink);color:var(--surface);border-color:var(--ink)}
:focus-visible,#times input:focus-visible+span{outline:.2rem solid var(--accent);outline-offset:.15rem}
button,a{font-weight:600;margin-top:1.25rem;text-decoration:none;text-align:center;display:block}button:disabled{opacity:.55}
#status:not(:empty){font-weight:550;color:var(--ink);margin-top:1rem}#status:focus{outline:none}
[hidden]{display:none!important}
</style></head>
<body><main><header><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><path d="M14.5 80h71a4.5 4.5 0 0 1 4.5 4.5v0a4.5 4.5 0 0 1 -4.5 4.5h-71a4.5 4.5 0 0 1 -4.5 -4.5v-0a4.5 4.5 0 0 1 4.5 -4.5z" fill="#E7CE6A"/><path d="M28 6.9h0a8 8 0 0 1 8 8v52a8 8 0 0 1 -8 8h-0a8 8 0 0 1 -8 -8v-52a8 8 0 0 1 8 -8z" fill="#6A6A64"/><path d="M29.4 6.8h0a8 8 0 0 1 8 8v52a8 8 0 0 1 -8 8h-0a8 8 0 0 1 -8 -8v-52a8 8 0 0 1 8 -8z" fill="#55554F"/><path d="M29.167 7h0a8 8 0 0 1 8 8v52a8 8 0 0 1 -8 8h-0a8 8 0 0 1 -8 -8v-52a8 8 0 0 1 8 -8z" fill="#55554F"/><path d="M28.933 7.2h0a8 8 0 0 1 8 8v52a8 8 0 0 1 -8 8h-0a8 8 0 0 1 -8 -8v-52a8 8 0 0 1 8 -8z" fill="#55554F"/><path d="M28.7 7.4h0a8 8 0 0 1 8 8v52a8 8 0 0 1 -8 8h-0a8 8 0 0 1 -8 -8v-52a8 8 0 0 1 8 -8z" fill="#55554F"/><path d="M28.467 7.6h0a8 8 0 0 1 8 8v52a8 8 0 0 1 -8 8h-0a8 8 0 0 1 -8 -8v-52a8 8 0 0 1 8 -8z" fill="#55554F"/><path d="M28.233 7.8h0a8 8 0 0 1 8 8v52a8 8 0 0 1 -8 8h-0a8 8 0 0 1 -8 -8v-52a8 8 0 0 1 8 -8z" fill="#55554F"/><path d="M28 8h0a8 8 0 0 1 8 8v52a8 8 0 0 1 -8 8h-0a8 8 0 0 1 -8 -8v-52a8 8 0 0 1 8 -8z" fill="#1F1F1D"/><path d="M54 36.9h10a14 14 0 0 1 14 14v10a14 14 0 0 1 -14 14h-10a14 14 0 0 1 -14 -14v-10a14 14 0 0 1 14 -14z" fill="#6A6A64"/><path d="M55.4 36.8h10a14 14 0 0 1 14 14v10a14 14 0 0 1 -14 14h-10a14 14 0 0 1 -14 -14v-10a14 14 0 0 1 14 -14z" fill="#55554F"/><path d="M55.167 37h10a14 14 0 0 1 14 14v10a14 14 0 0 1 -14 14h-10a14 14 0 0 1 -14 -14v-10a14 14 0 0 1 14 -14z" fill="#55554F"/><path d="M54.933 37.2h10a14 14 0 0 1 14 14v10a14 14 0 0 1 -14 14h-10a14 14 0 0 1 -14 -14v-10a14 14 0 0 1 14 -14z" fill="#55554F"/><path d="M54.7 37.4h10a14 14 0 0 1 14 14v10a14 14 0 0 1 -14 14h-10a14 14 0 0 1 -14 -14v-10a14 14 0 0 1 14 -14z" fill="#55554F"/><path d="M54.467 37.6h10a14 14 0 0 1 14 14v10a14 14 0 0 1 -14 14h-10a14 14 0 0 1 -14 -14v-10a14 14 0 0 1 14 -14z" fill="#55554F"/><path d="M54.233 37.8h10a14 14 0 0 1 14 14v10a14 14 0 0 1 -14 14h-10a14 14 0 0 1 -14 -14v-10a14 14 0 0 1 14 -14z" fill="#55554F"/><path d="M54 38h10a14 14 0 0 1 14 14v10a14 14 0 0 1 -14 14h-10a14 14 0 0 1 -14 -14v-10a14 14 0 0 1 14 -14z" fill="#1F1F1D"/></svg>Based</header>
<section><h1 id="title">Choose a time</h1><p id="zone"></p>
<form id="booking" hidden>
<label>Day<select id="day"></select></label>
<fieldset><legend>Available times</legend><div id="times"></div></fieldset>
<label>Your name<input id="name" autocomplete="name" required maxlength="80"></label>
<label>Email<input id="email" type="email" autocomplete="email" required maxlength="160"></label>
<p>Your name and email will be saved in the host’s Based calendar. No email is sent automatically.</p>
<button id="submit" type="submit">Confirm booking</button>
</form>
<p id="status" role="status" tabindex="-1">Checking available times…</p>
<a id="download" hidden download="meeting.ics">Add to calendar</a>
<noscript>Enable JavaScript to book a time.</noscript></section></main>
<script nonce="__NONCE__">
"use strict";
const secret = location.hash.slice(1);
history.replaceState(null, "", location.pathname);
const el = id => document.getElementById(id);
const statusText = message => { el("status").textContent = message; };
const day = new Intl.DateTimeFormat(undefined,{dateStyle:"full"});
const time = new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit",timeZoneName:"short"});
const zone = day.resolvedOptions().timeZone;
const key = [...crypto.getRandomValues(new Uint8Array(16))].map(n=>n.toString(16).padStart(2,"0")).join("");
const days = new Map();
async function post(path, data) {
  const response = await fetch(location.pathname.replace(/\/+$/,"") + "/" + path, {
    method:"POST", redirect:"error", cache:"no-store", credentials:"omit",
    headers:{"Content-Type":"application/json"}, body:JSON.stringify({secret,...data})
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error),{status:response.status});
  return result;
}
function draw() {
  el("times").replaceChildren();
  for (const slot of days.get(el("day").value) || []) {
    const label = document.createElement("label"), input = document.createElement("input"), span = document.createElement("span");
    input.type = "radio"; input.name = "slot"; input.required = true; input.value = String(slot.startMs);
    span.textContent = time.format(slot.startMs);
    label.append(input,span); el("times").append(label);
  }
}
el("day").onchange = draw;
async function load(message) {
  el("booking").hidden = true;
  if (!secret) { statusText("Open the complete link from your host."); return; }
  try {
    const result = await post("slots",{});
    const chosen = el("day").value;
    days.clear(); el("day").replaceChildren();
    el("title").textContent = result.title;
    if (!result.slots.length) { statusText("No times remain. Ask the host for a new link."); return; }
    for (const s of result.slots) {
      const d = day.format(s.startMs);
      if (!days.has(d)) { days.set(d,[]); el("day").append(new Option(d,d)); }
      days.get(d).push(s);
    }
    const lengths = new Set(result.slots.map(s=>(s.endMs-s.startMs)/60000));
    el("zone").textContent = (lengths.size === 1 ? [...lengths][0]+" minutes · " : "") + "Times shown in " + zone;
    // After a conflict the visitor stays on the day they were looking at.
    if (days.has(chosen)) el("day").value = chosen;
    draw(); el("booking").hidden = false; statusText(message || "");
  } catch (e) { statusText(e.status ? e.message : "Unable to load times. Reopen the original link to try again."); }
}
function calendar(event) {
  const utc = ms => new Date(ms).toISOString().replace(/[-:]/g,"").replace(/\.\d+Z$/,"Z");
  const title = event.title.replace(/[\\;,]/g, c=>"\\"+c).replace(/[\r\n]/g," ");
  const ics = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Based//Booking//EN","BEGIN:VEVENT","UID:"+key+"@based",
    "DTSTAMP:"+utc(Date.now()),"DTSTART:"+utc(event.startMs),"DTEND:"+utc(event.endMs),"SUMMARY:"+title,
    "END:VEVENT","END:VCALENDAR",""].join("\r\n");
  el("download").href = URL.createObjectURL(new Blob([ics],{type:"text/calendar;charset=utf-8"}));
  el("download").hidden = false;
}
el("booking").onsubmit = async e => {
  e.preventDefault();
  if (el("submit").disabled) return;
  const startMs = Number(new FormData(e.currentTarget).get("slot"));
  el("submit").disabled = true; statusText("Confirming…");
  try {
    const booked = await post("reserve",{key,startMs,name:el("name").value,email:el("email").value});
    el("booking").hidden = true; el("booking").reset();
    el("title").textContent = "Booking confirmed";
    el("zone").textContent = booked.title;
    statusText(day.format(booked.startMs)+" · "+time.format(booked.startMs)+" – "+time.format(booked.endMs));
    el("status").focus();
    calendar(booked);
  } catch (err) {
    if (err.status === 409) await load(err.message);
    else { if (err.status === 410) el("booking").hidden = true; statusText(err.status ? err.message : "Connection interrupted. Retry with the same details."); }
  } finally { el("submit").disabled = false; }
};
void load();
</script></body></html>`.replaceAll("__NONCE__", nonce),
  };
}
