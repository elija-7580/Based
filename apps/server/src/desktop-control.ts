// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ToolHost } from "@based/brain";
import { localDesktop, type DesktopAdapter } from "./desktop-control-native.js";

type Environment = Readonly<Record<string, string | undefined>>;
const tool = "local_app_control";
const fail = (text: string) => ({ isError: true, text });
const ok = (result: object) => ({ isError: false, text: JSON.stringify(result) });

// One system prompt for the whole process. Concurrent runs must not generate a second
// dialog over the first or authorize a pending action using an answer meant for another.
let busy = false;
function configured(raw: string, platform: DesktopAdapter["platform"]): Map<string, string[]> | undefined {
  if (raw.length > 8_192) return;
  let obj: unknown;
  try { obj = JSON.parse(raw); } catch { return; }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
  const apps = new Map<string, string[]>();
  for (const [app, labels] of Object.entries(obj)) {
    const allowedID = platform === "darwin"
      ? /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/
      : /^\/(?:usr\/bin|usr\/local\/bin|opt)(?:\/[a-zA-Z0-9_+-][a-zA-Z0-9_.+-]*)+$/;
    if (!allowedID.test(app) || app.length > 160 || !Array.isArray(labels) || !labels.length || labels.length > 64) return;
    if (!labels.every(b => typeof b === "string" && b.length && b.length <= 80 &&
        b === b.trim() && !/[\p{C}\p{Zl}\p{Zp}]/u.test(b))) return;
    apps.set(app, [...new Set<string>(labels)]);
  }
  return apps.size && apps.size <= 16 ? apps : undefined;
}

/** Local opt-in only. No chooser, script, general pointer events, keyboard or clipboard. */
export function desktopControlHost(env: Environment, desktop = localDesktop(), stillAllowed: () => boolean = () => true): ToolHost | undefined {
  const raw = env.BASED_DESKTOP_APPS;
  if (!raw || !desktop) return;
  const apps = configured(raw, desktop.platform);
  if (!apps) return;
  return {
    specs: [{
      name: tool,
      description: "Inspect the available approved buttons or press one exact button in the foreground desktop app on this device. Each call requires confirmation there. Never retry a press automatically.",
      inputSchema: {
        type: "object", properties: {
          app: { type: "string", enum: [...apps.keys()] },
          action: { type: "string", enum: ["inspect", "press"] },
          button: { type: "string", description: "Only for press. Exact label from inspect." },
        }, required: ["app", "action"], additionalProperties: false,
      },
    }],
    isWrite: () => true,
    async call(name, input, signal) {
      if (name !== tool || !input || typeof input !== "object" || Array.isArray(input) ||
          Object.keys(input).some(k => !["app", "action", "button"].includes(k))) return fail("Invalid desktop request.");
      const { app, action, button } = input;
      if (typeof app !== "string" || !apps.has(app) || (action !== "press" && action !== "inspect")) return fail("Unknown desktop app or action.");
      const labels = apps.get(app)!;
      const press = action === "press" && typeof button === "string" && labels.includes(button) ? button : undefined;
      if (action === "press" ? !press : "button" in input) return fail("Choose one configured button for press, or omit button for inspect.");
      if (busy) return fail("Another desktop request is pending.");
      const ended = () => signal?.aborted || env.BASED_DESKTOP_APPS !== raw || !stillAllowed();
      if (ended()) return fail("Desktop access ended.");
      const message = press
        ? "Press " + JSON.stringify(press) + " once in the front window of " + app + "?"
        : "Share the names of available approved buttons in the front window of " + app + " with the agent?";
      busy = true;
      let dispatched = false;
      try {
        if (!await desktop.confirm(message, signal, app)) return fail("Desktop request declined.");
        if (ended()) return fail("Desktop access ended.");
        dispatched = true;
        const output = await desktop.control({ app, buttons: press ? [press] : labels, ...(press ? { press } : {}) }, signal);
        if (ended()) return fail("Desktop access ended. Check the app before repeating any action.");
        if (press) return output === "pressed" ? ok({ app, pressed: press }) : fail("Press not confirmed. Check the app before retrying.");
        const seen: unknown = JSON.parse(output);
        if (!Array.isArray(seen) || seen.length > 512 || !seen.every(label => typeof label === "string" && labels.includes(label))) return fail("Unexpected desktop response.");
        // Omit ambiguous labels, even if an app exposes several buttons with the same name.
        return ok({ app, buttons: labels.filter(label => seen.indexOf(label) >= 0 && seen.indexOf(label) === seen.lastIndexOf(label)) });
      } catch {
        // Process errors contain full command lines, potentially including local configuration.
        if (press && dispatched) return fail("Press result unknown. Check the active window, exact button and permissions. Do not retry automatically.");
        return fail("Desktop unavailable. Check the foreground app, accessibility permissions and local approval.");
      } finally {
        busy = false;
      }
    },
  };
}
