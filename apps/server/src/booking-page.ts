// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { PUBLIC_BRAND, PUBLIC_STYLE, publicPage } from "./public-page.js";

// Standalone on the restricted share port (public-page.ts).
export function bookingPage() {
  return publicPage(String.raw`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Choose a time · Based</title>
<style nonce="__NONCE__">
${PUBLIC_STYLE}
#times{display:grid;grid-template-columns:repeat(auto-fit,minmax(7rem,1fr));gap:.5rem;margin-top:.55rem}
#times label{position:relative}
#times input{position:absolute;inset:0;opacity:0;cursor:pointer;margin:0}
#times span{display:block;text-align:center;padding:.8rem .3rem;border:1px solid var(--line);border-radius:.7rem;font-variant-numeric:tabular-nums;font-weight:500}
#times input:checked+span{background:var(--ink);color:var(--surface);border-color:var(--ink)}
#times input:focus-visible+span{outline:.2rem solid var(--accent);outline-offset:.15rem}
</style></head>
<body><main>${PUBLIC_BRAND}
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
</script></body></html>`);
}
