// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Everything on the site that reacts and is neither the demo window nor paper: menus, waitlist, the scenes, the pickers.
import { story, plan, PLAN_END, flow, FLOW_SAYS, meeting } from "../demo/scenes.mjs";
import { MINIS } from "../demo/minis.mjs";
import { morph, calm } from "./morph.mjs";
import { mountAll } from "./demo.mjs";
import { papers } from "./paper.mjs";

const $$ = (q, r = document) => [...r.querySelectorAll(q)];
const typing = (el) => el instanceof HTMLElement && (el.matches("input:not([type=radio], [type=checkbox], [type=range]), textarea, select") || el.isContentEditable);

/* Header menus: one open at a time, Escape and a click outside close it. */
function menus() {
  const all = $$(".top details");
  for (const d of all) {
    d.addEventListener("toggle", () => { if (d.open) for (const o of all) if (o !== d && !o.contains(d) && !d.contains(o)) o.open = false; });
    if (matchMedia("(hover: hover) and (min-width: 960px)").matches && d.matches(".mn")) {
      let t; d.addEventListener("pointerenter", () => { clearTimeout(t); d.open = true; }); d.addEventListener("pointerleave", () => { t = setTimeout(() => { d.open = false; }, 160); });
      d.querySelector("summary").addEventListener("click", (e) => { if (e.detail) { e.preventDefault(); d.open = true; } });
    }
  }
  document.addEventListener("click", (e) => { for (const d of all) if (d.open && !d.contains(e.target)) d.open = false; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") for (const d of all) if (d.open) { d.open = false; if (d.contains(document.activeElement)) d.querySelector("summary").focus(); } });
}

/* On a phone long lists start folded: the footer and the later clauses of the contract. Without a script they stay open. */
const PHONE = matchMedia("(max-width: 640px)");
function folds() {
  for (const d of $$("[data-fold]")) { d.open = !PHONE.matches; d.querySelector("summary").tabIndex = PHONE.matches ? 0 : -1; }
}

/* While the waitlist form or button at the top is in view, the button in the header would say the same thing twice (phones only, site.css). */
let watched;
function twice() {
  const f = document.querySelector(`.intro form[data-waitlist], .page-h .btn[href="/beta/"]`);
  watched?.disconnect(); document.body.toggleAttribute("data-form", Boolean(f));
  if (f) (watched = new IntersectionObserver((es) => { document.body.toggleAttribute("data-form", es.at(-1).isIntersecting); })).observe(f);
}

/* The folder on a phone: a swipe over the sheet turns to the next tab. */
function swipes() {
  for (const el of $$(".leaves")) {
    const tabs = $$("input[name=area]", el.closest(".folder")); let from = null;
    el.addEventListener("touchstart", (e) => { const t = e.touches[0]; from = e.touches.length === 1 ? [t.clientX, t.clientY] : null; }, { passive: true });
    el.addEventListener("touchend", (e) => {
      if (!from) return;
      const t = e.changedTouches[0], x = t.clientX - from[0], y = t.clientY - from[1], next = tabs.findIndex((i) => i.checked) + (x < 0 ? 1 : -1); from = null;
      if (Math.abs(x) > 48 && Math.abs(x) > Math.abs(y) * 1.6 && tabs[next]) tabs[next].checked = true;
    }, { passive: true });
  }
}

/* The screens of the iPhone app stand next to each other. On a phone one fills the width; a swipe or a tap on its name shows the next. */
function screens() {
  for (const el of $$(".phones:not([data-ready])")) {
    el.dataset.ready = ""; const pics = [...el.children], row = document.createElement("div"); row.className = "phones-t";
    const names = pics.map((p, i) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = p.dataset.label; b.addEventListener("click", () => el.scrollTo({ left: i * el.clientWidth, behavior: calm() ? "auto" : "smooth" })); return b; });
    const mark = () => { const at = Math.round(el.scrollLeft / el.clientWidth); names.forEach((b, i) => b.setAttribute("aria-pressed", String(i === at))); };
    row.append(...names); el.before(row); el.addEventListener("scroll", mark, { passive: true }); mark();
  }
}

/* Key caps show while ⌘ (or Ctrl) is held for a moment, the way the app does it. */
function keyCaps() {
  const root = document.documentElement; let t;
  const off = () => { clearTimeout(t); delete root.dataset.keys; };
  addEventListener("keydown", (e) => { off(); if ((e.key === "Meta" || e.key === "Control") && !e.repeat) t = setTimeout(() => { root.dataset.keys = "true"; }, 350); });
  addEventListener("keyup", off); addEventListener("blur", off);
}

/* Waitlist: same address and fields as today (server/waitlist.mjs). */
function waitlist() {
  for (const f of $$("form[data-waitlist]:not([data-ready])")) {
    f.dataset.ready = "true";
    const note = f.querySelector(".note"), before = note.innerHTML;
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const b = f.querySelector("button"), email = f.email.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { note.textContent = "That does not look like an email address."; note.dataset.state = "bad"; f.email.focus(); return; }
      b.disabled = true;
      try {
        const r = await fetch("/api/waitlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, website: f.website.value }) });
        if (!r.ok) throw new Error(String(r.status));
        const { mail } = await r.json().catch(() => ({}));
        note.textContent = `You are on the list. ${mail ? "A mail confirms it, and the next one comes when the beta opens for you." : "I will write when the beta opens for you."}`; note.dataset.state = "ok"; f.dataset.sent = "true";
      } catch { note.innerHTML = `That did not work. Please try again, or write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a>.`; note.dataset.state = "bad"; b.disabled = false; }
    });
    f.email.addEventListener("input", () => { if (note.dataset.state === "bad") { note.innerHTML = before; delete note.dataset.state; } });
  }
}

/* One mail, five steps: the step next to the reading position is on stage. */
function stories() {
  for (const el of $$("[data-story-scene]")) {
    const stage = el.querySelector(".stage"), steps = $$("[data-step]", el); let at = 0;
    const to = (n) => { if (n === at) return; at = n; morph(stage, story(n), { ms: 420 }); steps.forEach((s, i) => s.toggleAttribute("data-on", i === n)); };
    const ob = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) to(+e.target.dataset.step); }, { rootMargin: "-46% 0px -46% 0px" });
    steps.forEach((s) => ob.observe(s));
    stage.addEventListener("click", (e) => { const b = e.target.closest("[data-story]"); if (b) to(b.dataset.story === "yes" ? 4 : 2); });
  }
}

/* The plan runs once when it is seen and stops at the question. */
function plans() {
  for (const el of $$("[data-plan-scene]")) {
    const stage = el.querySelector(".stage"), again = el.querySelector("[data-plan-again]"); let t = 0, timer;
    const draw = () => { morph(stage, plan(t)); again.hidden = t < PLAN_END; };
    const run = () => { clearInterval(timer); timer = setInterval(() => { if (t === 5 || t >= PLAN_END) return clearInterval(timer); t++; draw(); if (t === 5 || t >= PLAN_END) clearInterval(timer); }, 1300); };
    new IntersectionObserver((es, ob) => { if (es[0].isIntersecting) { ob.disconnect(); if (calm()) { t = 5; draw(); } else run(); } }, { threshold: 0.6 }).observe(stage);
    stage.addEventListener("click", (e) => { if (e.target.closest("[data-plan]")) { t = 6; draw(); run(); } });
    again.addEventListener("click", () => { t = 0; draw(); run(); });
  }
}

function flows() {
  for (const el of $$("[data-flow-scene]")) {
    const stage = el.querySelector(".stage"), says = el.querySelector("[data-flow-says]"), o = { model: "cloud", mail: true };
    el.addEventListener("change", (e) => { if (e.target.name.startsWith("model")) o.model = e.target.value; else o.mail = e.target.checked; morph(stage, flow(o)); says.textContent = FLOW_SAYS(o); });
  }
}

function meetings() {
  for (const el of $$("[data-meeting]")) {
    const m = { t: 17, playing: false, tasks: [] }; let last;
    const draw = () => morph(el, meeting(m));
    const tick = (now) => { if (!m.playing) return; const b = Math.floor(m.t); m.t = Math.min(66, m.t + ((now - last) / 1000) * 4); last = now; if (m.t >= 66) m.playing = false; if (Math.floor(m.t) !== b || !m.playing) draw(); requestAnimationFrame(tick); };
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-meet]"), bar = e.target.closest("[data-meet-bar]");
      if (bar) { const r = bar.getBoundingClientRect(); m.t = ((e.clientX - r.left) / r.width) * 66; return draw(); }
      if (!b) return;
      const [k, v] = b.dataset.meet.split(":");
      if (k === "play") { if (m.t >= 66) m.t = 0; m.playing = !m.playing; last = performance.now(); draw(); if (m.playing) requestAnimationFrame(tick); }
      if (k === "seek") { m.t = +v; draw(); }
      if (k === "task") { m.tasks.push(+v); draw(); }
    });
  }
}

/* The small examples next to a paragraph (demo/minis.mjs). */
function minis() {
  for (const el of $$("[data-mini]")) {
    const m = MINIS[el.dataset.mini]; let s = m.start();
    el.addEventListener("click", (e) => { const b = e.target.closest("[data-mini-do]"); if (!b) return; const [name, arg] = b.dataset.miniDo.split(":"); s = m.act(s, name, arg); morph(el, m.draw(s), { ms: 300 }); });
  }
}

/* "What do you use today?": cross out the tools, read where each of them lands. */
function stacks() {
  for (const el of $$("[data-stack]")) {
    const show = () => {
      const on = $$("input[type=checkbox]", el).filter((i) => i.checked).map((i) => i.value);
      const old = new Map($$("[data-lands]", el).map((r) => [r, r.getBoundingClientRect().top]));
      for (const r of $$("[data-lands]", el)) r.hidden = !on.includes(r.dataset.lands);
      el.querySelector("[data-stack-none]").hidden = on.length > 0;
      if (!calm()) for (const [r, top] of old) if (!r.hidden) { const d = top - r.getBoundingClientRect().top; r.animate(top ? [{ transform: `translateY(${d}px)` }, { transform: "none" }] : [{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "cubic-bezier(.22,.8,.24,1)" }); }
    };
    el.addEventListener("change", show); show();
  }
}

/* Pricing: what the list prices of the ticked tools add up to. */
function bills() {
  for (const el of $$("[data-bill]")) {
    const rows = $$(".row", el).map((row) => ({
      tool: row.querySelector("[data-price]"), seats: row.querySelector("input[type=number]"), line: row.querySelector("[data-line-price]"),
    }));
    const presets = $$("[data-example]", el);
    const dollars = (amount) => `$${amount.toLocaleString("en-US")}`;
    const show = () => {
      let total = 0;
      for (const { tool, seats, line } of rows) {
        seats.disabled = !tool.checked;
        const amount = +tool.dataset.price * (seats.validity.valid && seats.value ? seats.valueAsNumber : 1);
        line.textContent = tool.checked ? dollars(amount) : "";
        if (tool.checked) total += amount;
      }
      for (const button of presets) {
        const tools = button.dataset.example.split("|");
        button.setAttribute("aria-pressed", String(rows.every(({ tool }) => tool.checked === tools.includes(tool.value))));
      }
      el.querySelector("[data-sum]").textContent = dollars(total);
      el.querySelector("[data-year]").textContent = `${dollars(total * 12)} a year`;
    };
    for (const button of presets) button.addEventListener("click", () => {
      const tools = button.dataset.example.split("|");
      for (const { tool } of rows) tool.checked = tools.includes(tool.value);
      show();
    });
    for (const { seats } of rows) seats.addEventListener("blur", () => {
      if (!seats.validity.valid || !seats.value) seats.value = "1";
      show();
    });
    el.addEventListener("input", show);
    show();
  }
}

/* The keyboard: choose an area, or press a key and see what it does. */
function keyboards() {
  for (const el of $$("[data-keyboard]")) {
    const map = JSON.parse(el.querySelector("script[type='application/json']").textContent), says = el.querySelector("[data-key-says]"), keys = new Map($$("[data-key]", el).map((k) => [k.dataset.key, k])); let area = "Everywhere";
    const hint = (k) => { const x = map[area][k]; says.innerHTML = ""; if (x) { const b = document.createElement("kbd"); b.textContent = k.length === 1 ? k.toUpperCase() : k; says.append(b, " " + x); } else says.textContent = `${area}: press a key or point at one.`; };
    const paint = () => { for (const [k, n] of keys) { n.toggleAttribute("data-on", k in map[area]); n.disabled = !(k in map[area]); } hint(); };
    el.addEventListener("change", (e) => { area = e.target.value; paint(); });
    el.addEventListener("pointerover", (e) => { const k = e.target.closest("[data-key]"); if (k) hint(k.dataset.key); });
    el.addEventListener("focusin", (e) => { const k = e.target.closest("[data-key]"); if (k) hint(k.dataset.key); });
    let seen = false; new IntersectionObserver((es) => { seen = es[0].isIntersecting; }, { threshold: 0.5 }).observe(el);
    document.addEventListener("keydown", (e) => { const k = e.key === "Backspace" ? "⌫" : e.key.toLowerCase(); if (!seen || typing(e.target) || e.metaKey || e.ctrlKey || !keys.has(k)) return; keys.get(k).setAttribute("data-down", ""); hint(k); });
    document.addEventListener("keyup", () => { for (const k of keys.values()) k.removeAttribute("data-down"); });
    paint();
  }
}

/* Lists with a filter field (integrations, shortcuts) and choices that show one panel (imports, MCP clients). */
function filters() {
  for (const el of $$("[data-filter]")) {
    const f = el.querySelector("input[type=search]"), none = el.querySelector("[data-none]");
    f.addEventListener("input", () => { const q = f.value.trim().toLowerCase(); let any = false; for (const g of $$("[data-group]", el)) { let n = 0; for (const r of $$("[data-row]", g)) { const hit = r.textContent.toLowerCase().includes(q); r.hidden = !hit; n += hit; } g.hidden = !n; any ||= n > 0; } none.hidden = any; });
  }
  for (const el of $$("[data-choice]")) el.addEventListener("change", (e) => { for (const p of $$("[data-panel]", el)) p.hidden = p.dataset.panel !== e.target.value; });
  for (const b of $$("[data-copy]")) b.addEventListener("click", async () => { const t = b.parentElement.querySelector("code").textContent; try { await navigator.clipboard.writeText(t); b.textContent = "Copied"; } catch { b.textContent = "Select and copy"; } setTimeout(() => { b.textContent = "Copy"; }, 1600); });
}

export function start() { menus(); keyCaps(); PHONE.addEventListener("change", folds); page(); }
/** Everything inside <main>; the preview calls it again after changing the page. */
export function page() { papers(); waitlist(); mountAll(); stories(); plans(); flows(); meetings(); minis(); stacks(); bills(); keyboards(); filters(); swipes(); screens(); folds(); twice(); }
