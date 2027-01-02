// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
/** Kleine Browser-Umgebung für die Tests: ergänzt, was Node nicht selbst mitbringt. */
class MemoryStorage {
  #items = new Map();
  getItem(key) { return this.#items.get(key) ?? null; }
  setItem(key, value) { this.#items.set(key, String(value)); }
  clear() { this.#items.clear(); }
}
const browser = { localStorage: new MemoryStorage(), innerWidth: 1280, innerHeight: 820 };
for (const [name, value] of Object.entries(browser)) if (!(name in globalThis)) globalThis[name] = value;
