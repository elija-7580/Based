// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Makes every [data-demo] on a page usable: clicks, keys, dragging, the slash menu. The first state is already in the
// page (scripts/build-next.mjs), so nothing jumps when this starts.
import { world } from "../demo/world.mjs";
import { app, findMails } from "../demo/views.mjs";
import { act } from "../demo/act.mjs";
import { parseQuickEntry } from "../demo/quick-entry.mjs";
import { morph } from "./morph.mjs";

const HOLD = 2600;
const field = (el) => el instanceof HTMLElement && (el.matches("input, textarea, select") || el.isContentEditable);

function mount(root) {
  const s = world();
  s.uid = root.dataset.demo; s.screen = root.dataset.screen || "home"; s.bare = root.dataset.bare === undefined ? "" : s.screen;
  if (root.dataset.view) { s.tasksView = root.dataset.view; s.dbView = root.dataset.view; }
  let used = false, over = false, g = 0;
  const draw = (opt) => { root.dataset.pal = String(s.palette !== null); morph(root, app(s), opt); if (s.palette !== null && !root.querySelector("[data-k=palette]:focus")) root.querySelector("[data-k=palette]")?.focus({ preventScroll: true }); };
  const later = (list) => { for (const x of list) setTimeout(() => { const n = act(s, ...x.do, parseQuickEntry); draw(); later(n); }, x.in); };
  const go = (name, arg, opt) => { used = true; const n = act(s, name, arg, parseQuickEntry); draw(opt); later(n); };

  // The next request arrives once somebody looks at the demo.
  if (!s.bare || s.bare === "agents") new IntersectionObserver((es, ob) => { if (es[0].isIntersecting) { ob.disconnect(); setTimeout(() => { act(s, "arrive", "reply"); draw(); }, HOLD); } }, { threshold: 0.45 }).observe(root);

  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-do]");
    if (b && !b.disabled) { const i = b.dataset.do.indexOf(":"); return go(i < 0 ? b.dataset.do : b.dataset.do.slice(0, i), i < 0 ? undefined : b.dataset.do.slice(i + 1)); }
    const block = e.target.closest("[data-block]");
    if (block) return insert(block.dataset.block);
    if (s.palette !== null && !e.target.closest(".pal")) go("close");
  });
  root.addEventListener("submit", (e) => { e.preventDefault(); const f = e.target.closest("[data-do-submit]"); if (f) go(f.dataset.doSubmit); });
  root.addEventListener("input", (e) => {
    const k = e.target.dataset.in;
    if (k === undefined) return e.target.matches("[data-line]") ? slash(e.target) : undefined;
    used = true; act(s, "type", [k, e.target.value], parseQuickEntry);
    if (k === "quick") { // only the reading below the field changes
      root.querySelector("[data-parsed]").innerHTML = s.parsed?.html ?? "Type an event the way you would say it. English and German work.";
      root.querySelector(".quick .ab").disabled = !s.parsed?.ok;
    } else if (k !== "say") draw({ ms: 180 });
  });

  root.addEventListener("pointerenter", () => { over = true; });
  root.addEventListener("pointerleave", () => { over = false; });
  document.addEventListener("keydown", (e) => {
    const inside = root.contains(document.activeElement);
    if (!inside && !(over && (document.activeElement === document.body || !document.activeElement))) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); return go(s.palette === null ? "find" : "close"); }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && s.past.length && !field(e.target)) { e.preventDefault(); return go("undo"); }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (s.palette !== null) {
      if (e.key === "Escape") return go("close");
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return go("pick", e.key === "ArrowDown" ? 1 : -1); }
      if (e.key === "Enter") { e.preventDefault(); return go("choose"); }
      return;
    }
    if (e.target.matches?.("[data-line]")) return line(e);
    if (field(e.target)) return;
    const k = e.key.toLowerCase(), need = s.runs.find((r) => r.status === "needs");
    const done = (...a) => { e.preventDefault(); go(...a); };
    if (g && Date.now() - g < 1200 && !s.bare) { g = 0; const to = { h: "home", i: "inbox", t: "tasks", d: "calendar", m: "mail", a: "agents" }[k]; if (to) return done("go", to); }
    if (k === "g") { g = Date.now(); return; }
    if (k === "z" && s.toast?.undo) return done("undo");
    if ((k === "y" || k === "d") && need && ["home", "inbox", "agents"].includes(s.screen)) return done(k === "y" ? "allow" : "deny", need.id);
    if (k === "/") { const q = root.querySelector("[data-in='q']"); if (q) { e.preventDefault(); return q.focus(); } if (!s.bare) return done("find"); }
    if (k === "r" && s.screen === "agents") { const f = s.runs.find((r) => r.id === s.run && r.status === "failed"); if (f) return done("retry", f.id); }
    if (s.screen === "mail") {
      const l = findMails(s.mails, s.q), i = l.findIndex((m) => m.id === s.mail);
      if (k === "e" && l[i]) return done("archive", s.mail);
      if (k === "a" && l[i] && !l[i].agent) return done("mailAgent", s.mail);
      if (k === "t" && l[i] && !l[i].task) return done("mailTask", s.mail);
      if ((k === "j" || k === "k") && l.length) return done("mail", l[Math.max(0, Math.min(l.length - 1, i + (k === "j" ? 1 : -1)))].id);
    }
    const views = s.screen === "tasks" ? ["tasksView", ["list", "board", "gantt"]] : s.screen === "database" ? ["dbView", ["table", "board", "timeline", "gallery", "chart"]] : null;
    if (views && views[1][+k - 1]) return done(views[0], views[1][+k - 1]);
    if (e.target.matches?.("[data-drag]") && /^Arrow(Left|Right)$/.test(e.key)) {
      const cols = ["open", "progress", "review", "done"], t = s.tasks.find((x) => x.id === e.target.dataset.drag), to = cols[cols.indexOf(t.status) + (e.key === "ArrowRight" ? 1 : -1)];
      if (to) done("move", [t.id, to]);
    }
  });

  // Cards follow the pointer; the column under it takes them.
  root.addEventListener("pointerdown", (e) => {
    const card = e.target.closest("[data-drag]");
    if (!card || e.button || e.pointerType === "touch") return;
    const x0 = e.clientX, y0 = e.clientY; let on = false, col = null;
    const move = (m) => {
      const dx = m.clientX - x0, dy = m.clientY - y0;
      if (!on && Math.hypot(dx, dy) < 5) return;
      if (!on) { on = true; card.classList.add("held"); root.classList.add("dragging"); }
      card.style.transform = `translate(${dx}px,${dy}px)`;
      const c = document.elementsFromPoint(m.clientX, m.clientY).map((n) => n.closest("[data-drop]")).find(Boolean) ?? null;
      if (c !== col) { col?.removeAttribute("data-over"); c?.setAttribute("data-over", ""); col = c; }
    };
    const up = () => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
      root.classList.remove("dragging");
      if (!on) return;
      const r = card.getBoundingClientRect(); card.classList.remove("held"); card.style.transform = "";
      const to = col?.dataset.drop;
      if (to) go("move", [card.dataset.drag, to], { fromRects: [[card.dataset.f, r]], ms: 260 }); else draw({ fromRects: [[card.dataset.f, r]] });
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
    e.preventDefault();
  });

  // The page: type "/" for blocks.
  const menu = () => root.querySelector("[data-slash]");
  function slash(el) {
    const m = menu(), text = el.textContent, at = /(?:^|\s)\/(\p{L}*)$/u.exec(text);
    if (!at) { m.hidden = true; return; }
    let first = true;
    for (const li of m.children) { li.hidden = !li.textContent.toLowerCase().includes(at[1].toLowerCase()); li.toggleAttribute("data-on", !li.hidden && first); if (!li.hidden) first = false; }
    m.hidden = first; m.style.top = `${el.offsetTop + el.offsetHeight + 4}px`;
  }
  function insert(kind) {
    const el = root.querySelector("[data-line]"), m = menu(); m.hidden = true;
    const text = el.textContent.replace(/\/\p{L}*$/u, "").trim();
    el.textContent = text; el.dataset.kind = kind; el.focus();
  }
  function commit(el) {
    const kind = el.dataset.kind ?? "p", text = el.textContent.trim();
    if (!text) { delete el.dataset.kind; return; }
    const b = document.createElement("div"); b.className = "put"; b.dataset.kind = kind;
    if (kind === "todo") { const l = document.createElement("label"), i = document.createElement("input"), sp = document.createElement("span"); l.className = "todo"; i.type = "checkbox"; sp.textContent = text; l.append(i, sp); b.append(l); } else b.textContent = text;
    el.before(b); el.textContent = ""; if (kind !== "todo" && kind !== "list") delete el.dataset.kind;
  }
  function line(e) {
    const m = menu();
    if (!m.hidden) {
      const l = [...m.children].filter((x) => !x.hidden), i = l.findIndex((x) => x.hasAttribute("data-on"));
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); l[i]?.removeAttribute("data-on"); l[(i + (e.key === "ArrowDown" ? 1 : -1) + l.length) % l.length].setAttribute("data-on", ""); return; }
      if (e.key === "Enter") { e.preventDefault(); return insert(l[i].dataset.block); }
      if (e.key === "Escape") { m.hidden = true; return; }
    }
    if (e.key === "Enter") { e.preventDefault(); commit(e.target); }
    if (e.key === "Backspace" && !e.target.textContent) delete e.target.dataset.kind;
  }
  root.addEventListener("paste", (e) => { if (e.target.matches("[data-line]")) { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\s+/g, " ")); } });
  root.tabIndex = -1; root.dataset.ready = "true";
  return { go, state: s, used: () => used };
}

export const mountAll = (scope = document) => [...scope.querySelectorAll("[data-demo]:not([data-ready])")].map(mount);
