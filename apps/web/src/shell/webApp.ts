// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

type Prompt = Event & { prompt(): Promise<unknown> };
type ShellState = "installing" | "ready" | "waiting" | "unavailable" | "insecure";
interface WebAppState { shell: ShellState; prompt?: Prompt; installed?: boolean }

// Test builds (scripts/web-app-shell.ts). A test that opens the app offline asks for the shipped worker instead.
// Chromium only (userAgentData): the lazy worker is active within moments, and in WebKit Playwright no longer sees the
// requests of a page with an active worker, so routes would silently stop applying after the first reload.
declare const __BASED_LAZY_SHELL__: boolean;
const lazyShell = () => typeof __BASED_LAZY_SHELL__ !== "undefined" && __BASED_LAZY_SHELL__ && "userAgentData" in navigator
  && (globalThis as { __basedFullShell?: boolean }).__basedFullShell !== true;

// Same reason: a page without a worker keeps the routes of a test working in WebKit until its first reload.
const claimAllowed = () => (navigator as Navigator).webdriver !== true || (globalThis as { __basedFullShell?: boolean }).__basedFullShell === true;

let state: WebAppState = { shell: "installing" };
const listeners = new Set<() => void>();
export const webApp = {
  get: () => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  install: async () => {
    const prompt = state.prompt;
    if (!prompt) return;
    set({ prompt: undefined });
    try { await prompt.prompt(); } catch { /* Instructions in Settings remain available. */ }
  },
};
function set(patch: Partial<WebAppState>) {
  state = { ...state, ...patch };
  listeners.forEach((f) => f());
}

/** `first`: no version was active here before. A page that skipped its worker on purpose (forced reload) keeps going without. */
function observeRegistration(registration: ServiceWorkerRegistration, first: boolean) {
  const observed = new WeakSet<ServiceWorker>();
  let claimed = !first || !claimAllowed();
  const update = () => {
    const { active, waiting, installing } = registration;
    for (const worker of [active, waiting, installing]) {
      if (worker && !observed.has(worker)) {
        observed.add(worker);
        worker.addEventListener("statechange", update);
      }
    }
    const ready = active?.state === "activated";
    if (ready && !claimed) {
      claimed = true;
      if (!navigator.serviceWorker.controller) active.postMessage("based-claim");
    }
    set({ shell: ready && waiting ? "waiting" : ready ? "ready" : installing || waiting || active ? "installing" : "unavailable" });
  };
  registration.addEventListener("updatefound", update);
  update();
}

/** Run only from the owner entry point. A shared link, OAuth window or native bundle never registers a worker. */
export function installWebApp() {
  if (!globalThis.isSecureContext) return set({ shell: "insecure" });
  if (self !== top || !("serviceWorker" in navigator)) return set({ shell: "unavailable" });
  const base = new URL(import.meta.env.BASE_URL, location.href);
  if (base.origin !== location.origin || !/^https?:$/.test(base.protocol)) return set({ shell: "unavailable" });
  addEventListener("beforeinstallprompt", (event) => {
    if (typeof (event as Prompt).prompt !== "function") return;
    set({ prompt: event as Prompt });
  });
  addEventListener("appinstalled", () => set({ installed: true, prompt: undefined }));
  const register = async () => {
    try {
      const workers = navigator.serviceWorker;
      const script = new URL(lazyShell() ? "based-sw-lazy.js" : "based-sw.js", base);
      // Never replace another app's service worker at the same path.
      const existing = await workers.getRegistration(base.href);
      if (existing?.scope === base.href && [existing.active, existing.waiting, existing.installing]
        .some((worker) => worker && worker.scriptURL !== script.href)) return set({ shell: "unavailable" });
      observeRegistration(await workers.register(script, { scope: base.href, updateViaCache: "none" }), !existing?.active);
    } catch {
      // Private browsing, storage policy or a blocked worker must not prevent the editor opening.
      set({ shell: "unavailable" });
    }
  };
  if (document.readyState === "complete") void register();
  else addEventListener("load", register, { once: true });
}

export function installHint(agent: string, touch: number) {
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touch > 1)) {
    return "In Safari, tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add.";
  }
  if (/Macintosh/.test(agent) && /Safari/.test(agent) && !/Chrome|Chromium|Firefox/.test(agent)) {
    return "In Safari, open File and choose Add to Dock.";
  }
  if (/Android/.test(agent)) return "In Chrome, open the menu, tap Add to Home screen and choose Install.";
  return "In Chrome or Edge, select the install icon in the address bar or use the browser’s app menu.";
}
