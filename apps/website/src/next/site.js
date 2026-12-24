// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Small behaviour for the new home page: the area tabs, the approval example and the waitlist form.
(function () {
  "use strict";

  // ---- Areas: one tab row, one picture. App pictures live in shots/<name>-light.webp and -dark.webp. ----
  var LINES = {
    tasks: "Tasks are grouped by status, with priority and due date.",
    page: "Pages with blocks and a slash menu. If you know Notion, you know this.",
    database: "Tables, boards, timelines and calendars over the same rows.",
    inbox: "Approvals, finished runs and due tasks arrive in one inbox."
  };
  var ALT = { inbox: "Inbox in Based", tasks: "Tasks in Based", database: "A database in Based", page: "A page in Based" };
  var tabs = [].slice.call(document.querySelectorAll('[role="tab"]'));
  var panel = document.getElementById("area-panel");
  function select(tab, focus) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    });
    var name = tab.dataset.shot;
    panel.setAttribute("aria-labelledby", tab.id);
    panel.querySelector("[data-line]").textContent = LINES[name];
    panel.querySelector("[data-dark]").srcset = "shots/" + name + "-dark.webp";
    var img = panel.querySelector("[data-light]");
    img.src = "shots/" + name + "-light.webp";
    img.alt = ALT[name];
    if (focus) tab.focus();
  }
  tabs.forEach(function (tab, i) {
    tab.addEventListener("click", function () { select(tab); });
    tab.addEventListener("keydown", function (e) {
      var step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      select(tabs[(i + step + tabs.length) % tabs.length], true);
    });
  });

  // ---- Approval example: Allow and Deny by click, or A and D while the example is on screen. ----
  var demo = document.querySelector("[data-demo]");
  if (demo) {
    var rows = [].slice.call(demo.querySelectorAll("[data-row]"));
    var count = demo.querySelector("[data-count]");
    var empty = demo.querySelector("[data-empty]");
    var reset = demo.querySelector("[data-reset]");
    var visible = false;
    var pending = function () { return rows.filter(function (r) { return !r.dataset.state; }); };
    var refresh = function () {
      var n = pending().length;
      count.textContent = n ? String(n) : "";
      // Only the first open row carries the keys and the blue Allow: one decision at a time.
      rows.forEach(function (r) { r.toggleAttribute("data-next", r === pending()[0]); });
      empty.hidden = n > 0;
      reset.hidden = n === rows.length;
    };
    var decide = function (row, allowed) {
      if (!row || row.dataset.state) return;
      row.dataset.state = allowed ? "allowed" : "denied";
      row.querySelector("use").setAttribute("href", allowed ? "#c-done" : "#c-stopped");
      var v = document.createElement("span");
      v.className = "verdict";
      v.setAttribute("role", "status");
      v.textContent = allowed ? row.dataset.yes : row.dataset.no;
      row.appendChild(v);
      var hadFocus = row.contains(document.activeElement);
      refresh();
      if (hadFocus) { var next = pending()[0]; (next ? next.querySelector("[data-allow]") : reset).focus(); }
    };
    rows.forEach(function (row) {
      row.querySelector("[data-allow]").addEventListener("click", function () { decide(row, true); });
      row.querySelector("[data-deny]").addEventListener("click", function () { decide(row, false); });
    });
    reset.addEventListener("click", function () {
      rows.forEach(function (row) {
        delete row.dataset.state;
        row.querySelector("use").setAttribute("href", "#c-needs");
        var v = row.querySelector(".verdict");
        if (v) v.remove();
      });
      refresh();
    });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }, { threshold: 0.6 }).observe(demo);
    }
    document.addEventListener("keydown", function (e) {
      if (!visible || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
      var k = e.key.toLowerCase();
      if (k === "a") decide(pending()[0], true);
      else if (k === "d") decide(pending()[0], false);
    });
    refresh();
  }

  // ---- Waitlist: same call as the current site (POST /api/waitlist, honeypot field "website"). ----
  [].slice.call(document.querySelectorAll("[data-waitlist]")).forEach(function (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var note = form.querySelector("[data-note]");
      var body = { email: form.email.value.trim(), name: "", role: "", website: form.website.value };
      var done = function (ok) {
        note.dataset.state = ok ? "ok" : "error";
        note.textContent = ok ? "Thanks. You are on the list."
          : "That did not go through. Please try again in a minute.";
        if (ok) form.email.value = "";
      };
      fetch("/api/waitlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(function (r) { done(r.ok); }, function () { done(false); });
    });
  });
})();
